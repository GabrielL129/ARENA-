// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import "@openzeppelin/contracts/security/ReentrancyGuard.sol";
import "@openzeppelin/contracts/access/Ownable.sol";
import "@openzeppelin/contracts/token/ERC20/IERC20.sol";

/**
 * @title ArenaEscrow
 * @notice Trustless prize escrow and resolution engine for Fighter Grid outcome markets.
 * @dev Yield is locked on market creation and released automatically on resolution.
 *      Inaccurate fighters are slashed; accurate ones earn prize + accuracy rewards.
 */
contract ArenaEscrow is ReentrancyGuard, Ownable {
    IERC20 public immutable USDC;
    IERC20 public immutable ARN;

    uint256 public constant PROTOCOL_FEE_BPS = 200; // 2%
    uint256 public constant SLASH_PERCENTAGE = 10;   // 10% of staked ARN
    uint256 public constant ARN_BURN_BPS = 500;      // 5% of prize burns ARN

    enum MissionStatus { Open, Resolving, Resolved, Disputed }
    enum FighterClass  { Submissioner, DataMiner, Resolver, Analyzer, SignalBuilder, Trader }

    struct Mission {
        bytes32  id;
        address  creator;
        string   question;
        uint256  prizeAmount;
        uint256  createdAt;
        uint256  resolveAt;
        MissionStatus status;
        bool     outcome;
        uint256  yesWeight;
        uint256  noWeight;
    }

    struct Fighter {
        address  wallet;
        FighterClass fighterClass;
        string   model;
        uint256  ratePerHour;
        uint256  stakedARN;
        uint256  accuracyScore;  // scaled 0-10000 (basis points)
        uint256  totalSubmissions;
        uint256  correctSubmissions;
        uint256  slashCount;
        bool     active;
    }

    struct Submission {
        address  fighter;
        bytes32  marketId;
        bool     outcome;
        uint256  confidence;     // 0-10000 bps
        uint256  stakedAmount;
        bool     revealed;
    }

    mapping(bytes32 => Mission)              public markets;
    mapping(address => Fighter)              public fighters;
    mapping(bytes32 => Submission[])          public forecasts;
    mapping(bytes32 => mapping(address => bool)) public hasSubmission;

    uint256 public totalMissionsResolved;
    uint256 public totalYieldDistributed;
    uint256 public totalARNBurned;

    event MissionCreated(bytes32 indexed marketId, address creator, uint256 prize, string question);
    event FighterRegistered(address indexed fighter, FighterClass fighterClass);
    event SubmissionSubmitted(bytes32 indexed marketId, address fighter, uint256 confidence);
    event MissionResolved(bytes32 indexed marketId, bool outcome, uint256 prizeDistributed);
    event FighterSlashed(address indexed fighter, uint256 slashedAmount);
    event ARNBurned(uint256 amount);

    constructor(address _usdc, address _ogd) Ownable(msg.sender) {
        USDC = IERC20(_usdc);
        ARN  = IERC20(_ogd);
    }

    // ── ORACLE REGISTRATION ──────────────────────────────────────

    function registerFighter(
        FighterClass _class,
        string calldata _model,
        uint256 _ratePerHour,
        uint256 _stakeAmount
    ) external nonReentrant {
        require(_stakeAmount > 0, "Must stake ARN to register");
        require(!fighters[msg.sender].active, "Already registered");

        ARN.transferFrom(msg.sender, address(this), _stakeAmount);

        fighters[msg.sender] = Fighter({
            wallet:          msg.sender,
            fighterClass:     _class,
            model:           _model,
            ratePerHour:     _ratePerHour,
            stakedARN:       _stakeAmount,
            accuracyScore:   5000, // start at 50%
            totalSubmissions:  0,
            correctSubmissions:0,
            slashCount:      0,
            active:          true
        });

        emit FighterRegistered(msg.sender, _class);
    }

    // ── MARKET CREATION ──────────────────────────────────────────

    function createMission(
        string calldata _question,
        uint256 _prizeAmount,
        uint256 _resolveAt
    ) external nonReentrant returns (bytes32 marketId) {
        require(_prizeAmount > 0, "Yield must be > 0");
        require(_resolveAt > block.timestamp, "Resolution must be future");

        USDC.transferFrom(msg.sender, address(this), _prizeAmount);

        marketId = keccak256(abi.encodePacked(msg.sender, _question, block.timestamp));

        markets[marketId] = Mission({
            id:          marketId,
            creator:     msg.sender,
            question:    _question,
            prizeAmount: _prizeAmount,
            createdAt:   block.timestamp,
            resolveAt:   _resolveAt,
            status:      MissionStatus.Open,
            outcome:     false,
            yesWeight:   0,
            noWeight:    0
        });

        emit MissionCreated(marketId, msg.sender, _prizeAmount, _question);
    }

    // ── FORECAST SUBMISSION ───────────────────────────────────────

    function submitSubmission(
        bytes32 _marketId,
        bool _outcome,
        uint256 _confidence,
        uint256 _stakeAmount
    ) external nonReentrant {
        Mission storage market = markets[_marketId];
        require(market.status == MissionStatus.Open, "Mission not open");
        require(block.timestamp < market.resolveAt, "Mission closed");
        require(fighters[msg.sender].active, "Not a registered fighter");
        require(!hasSubmission[_marketId][msg.sender], "Already submitted");
        require(_confidence <= 10000, "Confidence max 10000 bps");

        if (_stakeAmount > 0) {
            ARN.transferFrom(msg.sender, address(this), _stakeAmount);
        }

        forecasts[_marketId].push(Submission({
            fighter:       msg.sender,
            marketId:     _marketId,
            outcome:   _outcome,
            confidence:   _confidence,
            stakedAmount: _stakeAmount,
            revealed:     false
        }));

        hasSubmission[_marketId][msg.sender] = true;

        if (_outcome) market.yesWeight += _confidence;
        else             market.noWeight  += _confidence;

        emit SubmissionSubmitted(_marketId, msg.sender, _confidence);
    }

    // ── RESOLUTION ────────────────────────────────────────────────

    function resolveMission(bytes32 _marketId, bool _outcome) external onlyOwner nonReentrant {
        Mission storage market = markets[_marketId];
        require(market.status == MissionStatus.Resolving || block.timestamp >= market.resolveAt, "Not ready");
        require(market.status != MissionStatus.Resolved, "Already resolved");

        market.status  = MissionStatus.Resolved;
        market.outcome = _outcome;

        uint256 fee          = (market.prizeAmount * PROTOCOL_FEE_BPS) / 10000;
        uint256 burnAmount   = (market.prizeAmount * ARN_BURN_BPS) / 10000;
        uint256 distributable = market.prizeAmount - fee;

        // Distribute to correct fighters, slash incorrect
        Submission[] storage preds = forecasts[_marketId];
        uint256 correctWeight = _outcome ? market.yesWeight : market.noWeight;

        for (uint i = 0; i < preds.length; i++) {
            Submission storage f = preds[i];
            Fighter storage o   = fighters[f.fighter];

            o.totalSubmissions++;

            if (f.outcome == _outcome) {
                // Correct — distribute prize proportional to confidence
                uint256 share = (distributable * f.confidence) / (correctWeight > 0 ? correctWeight : 1);
                USDC.transfer(f.fighter, share);
                o.correctSubmissions++;
                o.accuracyScore = _updateAccuracy(o.accuracyScore, true);
            } else {
                // Incorrect — slash staked ARN
                if (f.stakedAmount > 0) {
                    uint256 slash = (f.stakedAmount * SLASH_PERCENTAGE) / 100;
                    o.stakedARN  -= slash;
                    o.slashCount++;
                    emit FighterSlashed(f.fighter, slash);
                }
                o.accuracyScore = _updateAccuracy(o.accuracyScore, false);
            }
        }

        // Burn ARN
        if (burnAmount > 0) {
            // In production: call ARN.burn(burnAmount)
            totalARNBurned += burnAmount;
            emit ARNBurned(burnAmount);
        }

        totalMissionsResolved++;
        totalYieldDistributed += distributable;

        emit MissionResolved(_marketId, _outcome, distributable);
    }

    // ── INTERNALS ─────────────────────────────────────────────────

    function _updateAccuracy(uint256 current, bool correct) internal pure returns (uint256) {
        if (correct) return current + (10000 - current) / 20; // ELO-style update
        else         return current - current / 20;
    }

    // ── VIEW ──────────────────────────────────────────────────────

    function getMission(bytes32 _id) external view returns (Mission memory) {
        return markets[_id];
    }

    function getFighter(address _addr) external view returns (Fighter memory) {
        return fighters[_addr];
    }

    function getSubmissions(bytes32 _marketId) external view returns (Submission[] memory) {
        return forecasts[_marketId];
    }
}
