// Mutable game state shared by every module.
import { rng } from './util.js';

export const CELL = 3;
export const Q = new URLSearchParams(location.search);

export const S = {
  WORLD: null,
  CO: [],
  N: 0,
  BYN: {},
  X0: -2520,
  X1: 2520,
  Y0: 0,
  Y1: 0,
  GW: 0,
  GH: 0,
  cgrid: null,
  pgrid: null,
  P: [],
  NA: [],
  ALS: [],
  OP: null,
  ATW: null,
  NAP: null,
  TRD: null,
  SAN: null,
  G: null,
  cam: { x: 0, y: 0, s: 0.2, min: 0.1, max: 4 },
  VW: 0,
  VH: 0,
  DPR: 1,
  R: rng(Date.now()),
  hits: [],
  shipHits: [],
  fxList: [],
  hl: null,
  M: null,
  occLabels: [],
  pickId: -1,
  ptr: new Map(),
  pinch: null,
  camT: null,
};

export function setR(seed) {
  S.R = rng(seed);
}
