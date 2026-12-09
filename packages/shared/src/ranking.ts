import type { ResultStatus } from './types.js';

export interface RankInput {
  id: string;
  categoryKey: string;
  status: ResultStatus;
  /**
   * Criterio de orden, comparado lexicográficamente de menor a mayor (menor = mejor).
   * - Individual: [timeMs]
   * - Posta americana: [-distanceMeters, timeMs]
   */
  rank: number[];
}

export interface RankOutput {
  positionInCategory: number | null;
  overallPosition: number | null;
}

function compareRank(a: number[], b: number[]): number {
  const length = Math.max(a.length, b.length);
  for (let i = 0; i < length; i++) {
    const diff = (a[i] ?? 0) - (b[i] ?? 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

/**
 * Calcula la posición general y dentro de la categoría.
 * Solo rankean los resultados con estado OK; DNS y DSQ quedan sin posición.
 */
export function rankResults(inputs: RankInput[]): Record<string, RankOutput> {
  const output: Record<string, RankOutput> = {};
  const ranked = inputs.filter((i) => i.status === 'OK');

  for (const input of inputs) {
    output[input.id] = { positionInCategory: null, overallPosition: null };
  }

  const overall = [...ranked].sort((a, b) => compareRank(a.rank, b.rank));
  overall.forEach((item, index) => {
    output[item.id].overallPosition = index + 1;
  });

  const byCategory = new Map<string, RankInput[]>();
  for (const item of ranked) {
    const list = byCategory.get(item.categoryKey) ?? [];
    list.push(item);
    byCategory.set(item.categoryKey, list);
  }
  for (const list of byCategory.values()) {
    list.sort((a, b) => compareRank(a.rank, b.rank));
    list.forEach((item, index) => {
      output[item.id].positionInCategory = index + 1;
    });
  }

  return output;
}
