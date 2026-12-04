// Lightweight relation checks — kept separate to avoid circular imports.
import { S } from './state.js';

export const allied = (a, b) => a === b || (S.NA[a] && S.NA[a].al >= 0 && S.NA[a].al === S.NA[b].al);
export const atWar = (a, b) => a !== b && S.ATW && S.ATW[a * S.N + b] === 1;
