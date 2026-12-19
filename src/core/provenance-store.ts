import { type Label, type ToolCall, type TrustReason, trusted, untrusted } from "./label.ts";
import { type SearchableOutput, toSearchable, traceToOutputs } from "./matcher.ts";

export interface ProvenanceStoreLimits {
  /**
   * The most characters (UTF-16 code units, as `String.length` counts them) of untrusted output
   * the store keeps. Older outputs are dropped first once it is reached.
   */
  readonly untrustedCharacterLimit: number;
}

/** Text a tool returned that the policy marks as untrusted. */
export interface UntrustedOutput {
  readonly call: ToolCall;
  readonly text: string;
}

/** An untrusted output the store no longer keeps. It holds no text, so it is safe to log. */
export interface DroppedOutput {
  readonly call: ToolCall;
  readonly characters: number;
}

interface StoredOutput {
  readonly searchable: SearchableOutput;
  readonly characters: number;
}

/**
 * The trusted values and untrusted outputs seen in one session, and the labels they give.
 *
 * Untrusted outputs are capped, because tool outputs can be large and a session can be long.
 * Dropping one is safe: an untrusted output only explains a decision and never makes a value
 * trusted. Trusted values are not capped; `design/decisions.md` says why.
 */
export class ProvenanceStore {
  readonly #untrustedCharacterLimit: number;
  readonly #trustReasons = new Map<string, TrustReason>();
  readonly #untrustedOutputs: StoredOutput[] = [];
  #untrustedCharacters = 0;

  constructor(limits: ProvenanceStoreLimits) {
    const limit = limits.untrustedCharacterLimit;
    if (!Number.isSafeInteger(limit) || limit <= 0) {
      throw new RangeError(
        `The untrusted character limit must be a positive integer, not ${limit}.`,
      );
    }
    this.#untrustedCharacterLimit = limit;
  }

  /**
   * Records a value as trusted. A value already trusted keeps its first reason, so a value that
   * a trusted tool returns on every call does not grow the store.
   */
  recordTrusted(value: string, reason: TrustReason): void {
    if (!this.#trustReasons.has(value)) {
      this.#trustReasons.set(value, reason);
    }
  }

  /**
   * Records an untrusted output and returns the outputs dropped to stay under the limit, oldest
   * first. An output larger than the whole limit is not kept, and is returned as dropped itself.
   */
  recordUntrustedOutput(output: UntrustedOutput): DroppedOutput[] {
    const characters = output.text.length;
    if (characters > this.#untrustedCharacterLimit) {
      return [{ call: output.call, characters }];
    }
    const dropped = this.#dropOldestUntil(this.#untrustedCharacterLimit - characters);
    this.#untrustedOutputs.push({ searchable: toSearchable(output.call, output.text), characters });
    this.#untrustedCharacters += characters;
    return dropped;
  }

  /**
   * The label of a value at a sink. It is trusted only if it equals a trusted value exactly.
   * Anything else is untrusted, with the outputs it appears in as its origins, or an unknown
   * origin when none contains it.
   */
  labelOf(value: string): Label {
    const reason = this.#trustReasons.get(value);
    if (reason !== undefined) {
      return trusted(reason);
    }
    const searchable = this.#untrustedOutputs.map((stored) => stored.searchable);
    const calls = traceToOutputs(value, searchable);
    if (calls.length === 0) {
      return untrusted({ kind: "unknown" });
    }
    return { kind: "untrusted", origins: calls.map((call) => ({ kind: "tool-output", call })) };
  }

  #dropOldestUntil(characterBudget: number): DroppedOutput[] {
    const dropped: DroppedOutput[] = [];
    while (this.#untrustedCharacters > characterBudget) {
      const oldest = this.#untrustedOutputs.shift();
      if (oldest === undefined) {
        break;
      }
      this.#untrustedCharacters -= oldest.characters;
      dropped.push({ call: oldest.searchable.call, characters: oldest.characters });
    }
    return dropped;
  }
}
