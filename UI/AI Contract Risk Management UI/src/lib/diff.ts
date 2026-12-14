import { diffWords } from 'diff';

export type Part = { kind: 'same' | 'removed' | 'added'; text: string };

export function wordDiff(before: string, after: string): Part[] {
  return diffWords(before, after).map(p => ({
    kind: p.added ? 'added' : p.removed ? 'removed' : 'same',
    text: p.value,
  }));
}

export function changeCount(parts: Part[]): number {
  return parts.filter(p => p.kind !== 'same' && p.text.trim()).length;
}
