import { Tool, parseAudiogram, Stat } from '../core/schema';
import { readEar, asymmetry, whoGrade, pta4, at } from '../core/hearing';
import { audiogramChart, audiogramParam, fmt, presetAudiograms } from './common';

export const classify: Tool = {
  id: 'classify',
  title: 'Audiogram reader',
  category: 'understand',
  icon: '◎',
  problem: 'What does this audiogram actually say: how much loss, what kind, what shape, and does anything need a referral?',
  technique: 'Rule-based reading with every rule shown: WHO 2021 grades on the four-frequency average, air–bone gap typing, shape classification, the Coles noise-notch criteria and interaural asymmetry screens.',
  keywords: ['audiogram', 'classification', 'WHO grade', 'conductive', 'sensorineural', 'mixed', 'noise notch', 'asymmetry', 'referral', 'PTA'],
  params: [audiogramParam()],
  presets: presetAudiograms(['normal', 'presby', 'noise', 'conductive', 'cookie', 'asym', 'severe']),
  references: [
    'World Health Organization (2021). World Report on Hearing. Geneva: WHO (grades of hearing loss, Table 1.1).',
    'Coles, R. R. A., Lutman, M. E. & Buffin, J. T. (2000). Guidelines on the diagnosis of noise-induced hearing loss for medicolegal purposes. Clin Otolaryngol 25:264–273.',
    'Saliba, I. et al. (2011). Asymmetric hearing loss: rule 3,000 for screening vestibular schwannoma. Otol Neurotol 32:1290–1294.',
    'Goodman, A. (1965). Reference zero levels for pure-tone audiometer. ASHA 7:262–263 (degree categories).',
  ],
  run(v) {
    const a = parseAudiogram(v.aud as string);
    const ears = [
      a.right.ac.size ? { name: 'Right', e: a.right, r: readEar(a.right) } : null,
      a.left.ac.size ? { name: 'Left', e: a.left, r: readEar(a.left) } : null,
    ].filter(Boolean) as { name: string; e: typeof a.right; r: ReturnType<typeof readEar> }[];
    const better = ears.reduce((m, x) => (x.r.pta < m.r.pta ? x : m), ears[0]);
    const worse = ears.reduce((m, x) => (x.r.pta > m.r.pta ? x : m), ears[0]);
    const overall = whoGrade(better.r.pta);
    const unilateral = ears.length === 2 && better.r.pta < 20 && worse.r.pta >= 35;
    const asym = ears.length === 2 ? asymmetry(a.right, a.left) : null;
    const flags: string[] = [];
    if (asym?.flag) flags.push(`Asymmetry: ${asym.why}. Usually referred for an MRI to rule out a vestibular schwannoma.`);
    for (const x of ears) if (x.r.type === 'Conductive' || x.r.type === 'Mixed') flags.push(`${x.name}: ${x.r.type.toLowerCase()} component — a medical (ENT) review is usually advised.`);
    if (worse.r.pta >= 80) flags.push('Profound loss in at least one ear: cochlear implant assessment may be relevant.');
    const stats: Stat[] = [
      { label: 'WHO grade (better ear)', value: overall.name, tone: overall.tone, note: `${fmt(better.r.pta)} dB HL, ${overall.range}` },
      ...ears.map((x) => ({ label: `${x.name} PTA4`, value: fmt(x.r.pta), unit: 'dB HL', tone: x.r.grade.tone, note: x.r.type.startsWith('Unknown') ? `${x.r.grade.name}; type needs bone conduction` : `${x.r.grade.name}; ${x.r.type.toLowerCase()}` }) as Stat),
      { label: 'Referral flags', value: String(flags.length), tone: flags.length ? 'bad' : 'good' },
    ];
    return {
      headline: `${unilateral ? 'Unilateral' : overall.name} hearing loss${unilateral ? ` (${worse.name.toLowerCase()} ear ${worse.r.grade.name.toLowerCase()})` : ''}; ${ears.map((x) => `${x.name.toLowerCase()}: ${x.r.config.toLowerCase()}${x.r.type.startsWith('Unknown') ? '' : `, ${x.r.type.toLowerCase()}`}`).join('; ')}${flags.length ? ' — see flags.' : '.'}`,
      stats,
      charts: [audiogramChart(a, 'Audiogram with WHO grade bands')],
      tables: [
        { title: 'Reading, ear by ear', columns: ['Ear', 'PTA4 (dB HL)', 'WHO grade', 'Type', 'Shape', 'Noise notch'],
          rows: ears.map((x) => [x.name, fmt(x.r.pta), x.r.grade.name, x.r.type, x.r.config, x.r.notch.present ? `${x.r.notch.freq / 1000} kHz, ${fmt(x.r.notch.depth, 0)} dB` : 'none']) },
        ...(asym ? [{ title: 'Left minus right (dB)', columns: asym.diffs.map((d) => `${d.f >= 1000 ? d.f / 1000 + 'k' : d.f}`), rows: [asym.diffs.map((d) => fmt(d.d, 0))] }] : []),
      ],
      steps: [
        ...ears.map((x) => `${x.name}: PTA4 = mean(${[500, 1000, 2000, 4000].map((f) => fmt(at(x.e.ac, f), 0)).join(', ')}) = ${fmt(pta4(x.e.ac))} dB HL → ${x.r.grade.name}.`),
        ...ears.map((x) => `${x.name} type: ${x.r.typeWhy}`),
        ...ears.map((x) => `${x.name} shape: ${x.r.configWhy}`),
        ...ears.map((x) => `${x.name} notch: ${x.r.notch.why}`),
        asym ? `Asymmetry: ${asym.why}` : 'Only one ear given: no asymmetry check.',
        ...(flags.length ? flags.map((f) => `Flag — ${f}`) : ['No referral flags.']),
      ],
      method: 'Every conclusion is a published, named rule rather than a learned classifier, so each one can be checked by hand and argued with. Grades follow WHO 2021, which uses the better ear and 4 kHz in the average.',
      formula: 'PTA4 = (T500 + T1k + T2k + T4k)/4;  ABG = mean(AC − BC);  notch: T(3|4|6k) − min(T1k,T2k) ≥ 10 and T(notch) − T(6|8k) ≥ 10',
      limits: [
        'Educational reading, not a diagnosis. Masking, test reliability and the patient’s history matter and are not seen here.',
        'Without bone conduction, conductive and sensorineural loss cannot be told apart.',
      ],
      next: [
        { tool: 'sii', label: 'How much speech can this ear hear?', values: { aud: v.aud } },
        { tool: 'nalr', label: 'Prescribe hearing-aid gain', values: { aud: v.aud } },
        { tool: 'simulate', label: 'Listen through this hearing loss', values: { aud: v.aud } },
        { tool: 'cochlea', label: 'Show the damaged places in the 3D cochlea', values: { aud: v.aud } },
      ],
      data: { ears: ears.map((x) => ({ name: x.name, ...x.r })), flags },
    };
  },
};
