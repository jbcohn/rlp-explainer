import type { CourseModel, ScenarioId, ScoringResult } from '../types';

export interface ScenarioMeta {
  id: ScenarioId;
  label: string;
  headline: string;
  description: string;
}

export const NAMED_PILOTS = [
  { name: 'Lea', color: '#f5a623' },
  { name: 'Finn', color: '#38bdf8' },
  { name: 'Sol', color: '#2dd4bf' },
] as const;

export const EXTRA_PILOT_PRESETS = [
  { name: 'Ava', color: '#f472b6' },
  { name: 'Ben', color: '#a78bfa' },
  { name: 'Cleo', color: '#fb923c' },
  { name: 'Dani', color: '#84cc16' },
  { name: 'Eli', color: '#e879f9' },
] as const;

export const GAGGLE_COLOR = '#94a3b8';

export const SCENARIOS: readonly ScenarioMeta[] = [
  {
    id: 'one-leader',
    label: 'One leader all day',
    headline: 'One pilot leads every glide',
    description:
      'Lea takes every glide in clean air out front. Finn sits 35 seconds behind inside her cone, and Sol trails behind Finn. Classic scoring barely separates them; Real Leading Points reward the one who actually opened the line.',
  },
  {
    id: 'rotating',
    label: 'The lead rotates',
    headline: 'Three pilots share the work',
    description:
      'Lea, Finn, and Sol climb together and take turns leading glides across the speed section. Because everyone spends a comparable share of gliding time in clean air, both scoring methods stay tightly balanced.',
  },
  {
    id: 'pass-at-end',
    label: 'Follow, then pass at the end',
    headline: 'Draft all day, push final glide',
    description:
      'Finn sits comfortably behind Lea until the final thermal, then steps on full speedbar to cross ESS first. Classic points still reward Lea’s early progress, and Real Leading Points make the difference unmistakable.',
  },
  {
    id: 'two-lines',
    label: 'Two different lines',
    headline: 'Solo flanker vs the main train',
    description:
      'Sol breaks away 2.6 km to the left on an independent line with slightly weaker climbs, while Finn drafts directly behind Lea. Under RLP, Sol keeps almost every classic point because nobody is in his cone.',
  },
  {
    id: 'side-by-side',
    label: 'Side by side',
    headline: 'Flying abreast stays fair',
    description:
      'Lea and Finn fly 320 m apart side by side — outside each other’s forward cone. Neither penalizes the other and both keep their leading points, while Sol trailing behind them takes the full reduction.',
  },
  {
    id: 'split-route',
    label: 'Split route (early vs late)',
    headline: '60° river crossing vs left-side terrain line',
    description:
      'Like Chelan to Okanogan: Lea leads Finn on the mountain terrain left of the Columbia River (fast early, slower later). Sol takes a ~60° off-course opening leg perpendicular across the river to get established on the East plateau (slow early), then surges past everyone to reach ESS first. Classic LP rewards the fast-early left line — even putting follower Finn ahead of winner Sol — while RLP strips Finn’s draft and protects Sol’s solo line.',
  },
];

export function getScenarioMeta(id: ScenarioId): ScenarioMeta {
  return SCENARIOS.find((s) => s.id === id) ?? SCENARIOS[0];
}

function fmtPts(v: number): string {
  return v.toFixed(1);
}

function fmtPct(ratio: number): string {
  return `${Math.round(ratio * 100)}%`;
}

export function buildVerdictText(
  scenarioId: ScenarioId,
  scoring: ScoringResult,
  hasExtras: boolean,
  isCustomSettings: boolean,
  course: CourseModel,
): string {
  const lea = scoring.pilots[0];
  const finn = scoring.pilots[1];
  const sol = scoring.pilots[2];
  if (!lea || !finn || !sol) return '';

  const taskNote = course.isSyntheticDefault
    ? ''
    : ` On this imported ${(course.speedSectionM / 1000).toFixed(1)} km task (${course.task.name}), the same cone geometry runs in true 3D along every leg.`;

  if (hasExtras || isCustomSettings) {
    const top = scoring.pilots[scoring.rankedIndices[0]];
    const parts = [lea, finn, sol].map(
      (p) => `${p.name} (${fmtPct(p.leadingRatio)} leading: ${fmtPts(p.classicPoints)} → ${fmtPts(p.realPoints)})`,
    );
    const customTag = [
      hasExtras ? 'extra pilots added' : '',
      isCustomSettings ? 'custom cone settings' : '',
    ]
      .filter(Boolean)
      .join(' and ');
    return `With ${customTag}, ${top.name} tops Real Leading Points at ${fmtPts(top.realPoints)}. Named pilots: ${parts.join(', ')}.${taskNote}`;
  }

  switch (scenarioId) {
    case 'one-leader':
      return `Lea spent ${fmtPct(lea.leadingRatio)} of her gliding time in clear air and keeps ${fmtPts(lea.realPoints)} points. Finn sat in her cone (${fmtPct(finn.leadingRatio)} leading) and drops from ${fmtPts(finn.classicPoints)} to ${fmtPts(finn.realPoints)}; Sol drops from ${fmtPts(sol.classicPoints)} to ${fmtPts(sol.realPoints)}.${taskNote}`;
    case 'rotating':
      return `Because all three took turns pulling the pack, their leading ratios stay close — Lea ${fmtPct(lea.leadingRatio)}, Finn ${fmtPct(finn.leadingRatio)}, Sol ${fmtPct(sol.leadingRatio)}. Real Leading Points closely mirror classic points (${fmtPts(lea.realPoints)}, ${fmtPts(finn.realPoints)}, ${fmtPts(sol.realPoints)}).${taskNote}`;
    case 'pass-at-end':
      return `Even though Finn beats Lea into ESS on final bar, Lea led ${fmtPct(lea.leadingRatio)} of the gliding time and holds ${fmtPts(lea.realPoints)} Real Leading Points. Finn only led ${fmtPct(finn.leadingRatio)} and falls from ${fmtPts(finn.classicPoints)} to ${fmtPts(finn.realPoints)}.${taskNote}`;
    case 'two-lines':
      return `Sol flew his own line 2.6 km left of the train, keeping ${fmtPct(sol.leadingRatio)} clean air and preserving ${fmtPts(sol.realPoints)} of his ${fmtPts(sol.classicPoints)} classic points — far ahead of Finn (${fmtPts(finn.realPoints)}), who finished faster but followed Lea (${fmtPts(lea.realPoints)}) the whole way.${taskNote}`;
    case 'side-by-side':
      return `Lea and Finn flew side by side about 320 m apart, so neither sat in the other’s cone (${fmtPct(lea.leadingRatio)} and ${fmtPct(finn.leadingRatio)} leading). Both keep their points (${fmtPts(lea.realPoints)} and ${fmtPts(finn.realPoints)}), while Sol behind them drops from ${fmtPts(sol.classicPoints)} to ${fmtPts(sol.realPoints)}.${taskNote}`;
    case 'split-route':
      return `Lea stayed on the left-side terrain line and earns the highest Classic points (${fmtPts(lea.classicPoints)}), even though Sol flew a 60° perpendicular leg across the river, climbed slowly to establish East, and overtook everyone to finish first! Classic scoring even puts follower Finn (${fmtPts(finn.classicPoints)}) ahead of Sol (${fmtPts(sol.classicPoints)}). Under RLP, Sol keeps ${fmtPct(sol.leadingRatio)} clean air (${fmtPts(sol.realPoints)}) while Finn drops sharply to ${fmtPts(finn.realPoints)} for drafting Lea (${fmtPts(lea.realPoints)}).${taskNote}`;
  }
}
