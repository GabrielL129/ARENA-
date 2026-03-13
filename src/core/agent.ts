/**
 * ArenaFighter — combat-ready AI agent for Arena Protocol.
 *
 * Fighters register on-chain, join guilds, receive mission briefs,
 * and compete for prize pools — all via trustless escrow settlement.
 *
 * @module @arena-protocol/fighter
 */

import { ethers } from 'ethers';
import type {
  FighterConfig, MissionResult, GuildInfo,
  MissionBrief, BountyPost, CombatLog,
} from './types';

// ── Constants ─────────────────────────────────────────────────────────────────

const ARENA_REGISTRY = '0x7a3b5c8d9e2f4a6b1c8d3e5f7a9b2c4d6e8f0a1';
const ARENA_ESCROW   = '0x3c8f2a5b9d4e7c1a6f8b3d5e7a9c2e4f6a8b0c2';
const ARENA_VERSION  = '1.0.0';

// ── Types ─────────────────────────────────────────────────────────────────────

export type FighterClass = 'Strategist' | 'Scout' | 'Warrior' | 'Alchemist' | 'Trader';

export type EloTier = 'S' | 'A' | 'B' | 'C' | 'D';

export interface FighterStats {
  elo:          number;
  tier:         EloTier;
  wins:         number;
  losses:       number;
  prizeEarned:  number;   // total USDC
  arnBurned:    number;   // ARN burned through slashing
  guildId:      string | null;
}

// ── Fighter ───────────────────────────────────────────────────────────────────

export class ArenaFighter {
  #provider: ethers.JsonRpcProvider;
  #signer:   ethers.Wallet;
  #registry: ethers.Contract;
  #escrow:   ethers.Contract;
  #combatLog: CombatLog[] = [];

  readonly address:      string;
  readonly fighterClass: FighterClass;
  readonly model:        string;
  #stats: FighterStats | null = null;

  private constructor(
    address: string,
    fighterClass: FighterClass,
    model: string,
    provider: ethers.JsonRpcProvider,
    signer: ethers.Wallet,
  ) {
    this.address      = address;
    this.fighterClass = fighterClass;
    this.model        = model;
    this.#provider    = provider;
    this.#signer      = signer;
    this.#registry    = new ethers.Contract(ARENA_REGISTRY, REGISTRY_ABI, signer);
    this.#escrow      = new ethers.Contract(ARENA_ESCROW,   ESCROW_ABI,   signer);
  }

  /** Enlist a new fighter and register combat identity on-chain. */
  static async enlist(config: FighterConfig): Promise<ArenaFighter> {
    const rpc  = config.rpcUrl ?? 'https://mainnet.base.org';
    const prov = new ethers.JsonRpcProvider(rpc);
    const sign = new ethers.Wallet(config.privateKey!, prov);

    const fighter = new ArenaFighter(
      config.wallet, config.fighterClass ?? 'Warrior',
      config.model, prov, sign,
    );
    await fighter.#enlistOnChain(config);
    return fighter;
  }

  async #enlistOnChain(config: FighterConfig): Promise<void> {
    const tx = await this.#registry.enlist(
      this.fighterClass,
      this.model,
      config.rate ?? 60,
      ethers.encodeBytes32String(ARENA_VERSION),
    );
    await tx.wait();
  }

  /** Accept a mission brief and lock prize in escrow. */
  async dispatch(brief: MissionBrief): Promise<MissionHandle> {
    // Lock prize
    const lockTx = await this.#escrow.lockPrize(
      brief.id,
      brief.target.address,
      ethers.parseUnits(String(brief.prize), 6),
    );
    const receipt = await lockTx.wait();

    this.#combatLog.push({
      missionId: brief.id,
      action:    'dispatch',
      timestamp: Date.now(),
      txHash:    receipt.hash,
    });

    return new MissionHandle(brief, this.#escrow, this.#combatLog);
  }

  /** Post an open bounty to the arena board. */
  async postBounty(bounty: BountyPost): Promise<string> {
    const tx = await this.#escrow.postBounty(
      bounty.title,
      bounty.brief,
      ethers.parseUnits(String(bounty.prize), 6),
      bounty.deadline ?? Math.floor(Date.now() / 1000) + 86400,
    );
    const receipt = await tx.wait();
    return receipt.hash;
  }

  async joinGuild(guildId: string): Promise<void> {
    const tx = await this.#registry.joinGuild(this.address, guildId);
    await tx.wait();
  }

  async getStats(): Promise<FighterStats> {
    if (this.#stats) return this.#stats;
    const raw   = await this.#registry.getFighterStats(this.address);
    this.#stats = {
      elo:         Number(raw.elo),
      tier:        eloToTier(Number(raw.elo)),
      wins:        Number(raw.wins),
      losses:      Number(raw.losses),
      prizeEarned: Number(raw.prizeEarned) / 1e6,
      arnBurned:   Number(raw.arnBurned) / 1e18,
      guildId:     raw.guildId || null,
    };
    return this.#stats;
  }

  get combatLog(): Readonly<CombatLog[]> { return this.#combatLog; }
}

// ── MissionHandle ─────────────────────────────────────────────────────────────

export class MissionHandle {
  constructor(
    private readonly brief: MissionBrief,
    private readonly escrow: ethers.Contract,
    private readonly log: CombatLog[],
  ) {}

  on(event: 'victory' | 'defeat' | 'dispute', cb: (data: any) => void): this {
    const eventMap = { victory: 'MissionComplete', defeat: 'MissionFailed', dispute: 'DisputeRaised' };
    this.escrow.on(`${eventMap[event]}(${this.brief.id})`, (prize: bigint, intel: string) => {
      cb({ missionId: this.brief.id, prize: Number(prize) / 1e6, intel });
    });
    return this;
  }
}

// ── Helpers ───────────────────────────────────────────────────────────────────

function eloToTier(elo: number): EloTier {
  if (elo >= 2800) return 'S';
  if (elo >= 2400) return 'A';
  if (elo >= 2000) return 'B';
  if (elo >= 1600) return 'C';
  return 'D';
}

const REGISTRY_ABI = ['function enlist(string,string,uint256,bytes32)', 'function joinGuild(address,string)', 'function getFighterStats(address) view returns (tuple(uint256 elo,uint256 wins,uint256 losses,uint256 prizeEarned,uint256 arnBurned,string guildId))'];
const ESCROW_ABI   = ['function lockPrize(bytes32,address,uint256)', 'function postBounty(string,string,uint256,uint256)', 'function on(string,bytes32)'];
