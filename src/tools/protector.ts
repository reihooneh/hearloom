import { Tool, InputError } from '../core/schema';
import { PROTECTORS, protectedLevel, OCT_F, nrrDerated } from '../core/exposure';
import { fmt } from './common';
import { normCdf } from '../core/math';

export function parseBands(s: string): number[] {
  if (s.length > 300) throw new InputError('Band list is too long.');
  const map = new Map<number, number>();
  for (const tok of s.trim().split(/[\s,]+/).filter(Boolean)) {
    const m = /^(\d{2,4}):(-?\d{1,3}(?:\.\d)?)$/.exec(tok);
    if (!m) throw new InputError(`“${tok.slice(0, 12)}” should look like 500:85.`);
    const f = Number(m[1]), L = Number(m[2]);
    if (!OCT_F.includes(f)) throw new InputError(`${f} Hz is not an octave band (use 63 … 8000).`);
    if (L < 0 || L > 150) throw new InputError('Band levels must be 0–150 dB.');
    map.set(f, L);
  }
  const missing = OCT_F.filter((f) => !map.has(f));
  if (missing.length) throw new InputError(`Missing bands: ${missing.join(', ')} Hz.`);
  return OCT_F.map((f) => map.get(f) as number);
}

const EN458 = (l: number): { word: string; tone: 'good' | 'warn' | 'bad' } =>
  l > 85 ? { word: 'insufficient', tone: 'bad' } : l > 80 ? { word: 'marginal', tone: 'warn' } : l >= 70 ? { word: 'good', tone: 'good' } : l >= 65 ? { word: 'acceptable', tone: 'good' } : { word: 'over-protected (isolating)', tone: 'warn' };

export const protector: Tool = {
  id: 'protector',
  title: 'Ear protection check',
  category: 'protect',
  icon: '◖',
  problem: 'Does this earplug or earmuff actually bring this noise to a safe level, without cutting you off?',
  technique: 'ISO 4869-2 octave-band method with assumed protection values (mean − α·SD), compared against the simple NRR derating.',
  keywords: ['earplug', 'earmuff', 'NRR', 'SNR', 'attenuation', 'PPE', 'protection', 'APV'],
  params: [
    { key: 'bands', label: 'Noise octave bands 63 Hz – 8 kHz (dB)', kind: 'text', rows: 2, maxLen: 300, def: '63:88 125:92 250:95 500:93 1000:90 2000:87 4000:84 8000:78' },
    { key: 'prot', label: 'Protector', kind: 'select', def: 'foam', options: Object.entries(PROTECTORS).map(([value, p]) => ({ value, label: p.label })) },
    { key: 'alpha', label: 'Protection performance', kind: 'select', def: '1', options: [{ value: '0', label: '50% of wearers (mean)' }, { value: '1', label: '84% of wearers (mean − 1 SD)' }, { value: '2', label: '98% of wearers (mean − 2 SD)' }] },
  ],
  presets: [
    { name: 'Lawnmower + foam plug', values: { bands: '63:88 125:92 250:95 500:93 1000:90 2000:87 4000:84 8000:78', prot: 'foam' } },
    { name: 'Same plug, pushed in badly', values: { bands: '63:88 125:92 250:95 500:93 1000:90 2000:87 4000:84 8000:78', prot: 'foamShallow' } },
    { name: 'Drummer + musician plug', values: { bands: '63:96 125:100 250:99 500:98 1000:100 2000:101 4000:99 8000:94', prot: 'musician' } },
    { name: 'Chainsaw + plug and muff', values: { bands: '63:92 125:96 250:100 500:103 1000:105 2000:106 4000:104 8000:100', prot: 'double', alpha: '2' } },
  ],
  references: [
    'ISO 4869-2:2018 Acoustics – Hearing protectors – Part 2: Estimation of effective A-weighted sound pressure levels.',
    'EN 458:2016 Hearing protectors – Recommendations for selection, use, care and maintenance.',
    'OSHA Technical Manual, Section III Chapter 5, Appendix IIIE (NRR derating).',
  ],
  run(v) {
    const bands = parseBands(v.bands as string);
    const alpha = Number(v.alpha);
    const p = PROTECTORS[v.prot as string];
    const r = protectedLevel(bands, p, alpha);
    const verdict = EN458(r.laProtected);
    const derated = nrrDerated(r.la, p.nrr);
    const all = Object.entries(PROTECTORS).map(([, q]) => ({ q, l: protectedLevel(bands, q, alpha).laProtected }));
    return {
      headline: `${fmt(r.la)} dBA outside → ${fmt(r.laProtected)} dBA at the ear for ${fmt(100 * normCdf(alpha), 0)}% of wearers: ${verdict.word}.`,
      stats: [
        { label: 'Unprotected', value: fmt(r.la), unit: 'dBA', tone: r.la > 85 ? 'bad' : 'good' },
        { label: 'At the ear', value: fmt(r.laProtected), unit: 'dBA', tone: verdict.tone, note: verdict.word },
        { label: 'NRR derating', value: fmt(derated), unit: 'dBA', note: '(NRR − 7)/2 shortcut' },
        { label: 'Attenuation', value: fmt(r.la - r.laProtected), unit: 'dB' },
      ],
      charts: [{
        title: 'Noise by octave, before and after the protector',
        type: 'line', xLog: true, xLabel: 'Octave band (Hz)', yLabel: 'A-weighted band level (dBA)',
        xTicks: OCT_F, xTickLabels: OCT_F.map((f) => (f >= 1000 ? `${f / 1000}k` : `${f}`)),
        series: [
          { name: 'Unprotected', points: OCT_F.map((f, i) => [f, bands[i] + [-26.2, -16.1, -8.6, -3.2, 0, 1.2, 1, -1.1][i]]), color: 3, marker: 'dot' },
          { name: 'At the ear', points: r.perBand.map((b) => [b.f, b.out]), color: 0, marker: 'dot' },
        ],
      }],
      tables: [
        { title: 'Per band', columns: ['Hz', 'Noise (dB)', 'APV (dB)', 'At ear (dBA)'], rows: r.perBand.map((b, i) => [b.f, fmt(bands[i], 0), fmt(b.apv), fmt(b.out)]) },
        { title: 'Every protector on this noise', columns: ['Protector', 'At ear (dBA)', 'EN 458'], rows: all.map(({ q, l }) => [q.label, fmt(l), EN458(l).word]) },
      ],
      steps: [
        `Assumed protection value per band: APV = mean − ${alpha}·SD (protects ${fmt(100 * normCdf(alpha), 0)}% of wearers if attenuation is normal).`,
        'Protected A-weighted level: L′A = 10·log10 Σ 10^((L_f + A_f − APV_f)/10).',
        `Result ${fmt(r.laProtected)} dBA. EN 458 aims for 70–80 dBA at the ear: enough to protect, not so much you cannot hear warnings or speech.`,
        `For comparison, the US label shortcut (NRR ${p.nrr} − 7)/2 gives ${fmt(derated)} dBA.`,
      ],
      method: 'Protectors attenuate low pitches less than high ones, so a single-number rating can mislead for bass-heavy noise; the octave method uses the noise’s own spectrum.',
      formula: "L′A = 10·log10 Σ_f 10^{0.1(L_f + A_f − (m_f − α·s_f))}",
      limits: [
        'Protector values here are illustrative typical figures, not test data for any product; use the manufacturer’s ISO 4869-1 data for real decisions.',
        'Real-world attenuation is often much lower than lab values because of fit; a fit test is the only way to know for one person.',
      ],
      next: [],
      data: r,
    };
  },
};
