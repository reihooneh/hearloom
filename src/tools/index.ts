// The registry: every tool in the suite, in hub order.
import { Tool } from '../core/schema';
import { slm } from './slm';
import { octave } from './octave';
import { dose } from './dose';
import { protector } from './protector';
import { listen } from './listen';
import { threshold } from './threshold';
import { psychometric } from './psychometric';
import { tinnitus } from './tinnitus';
import { classify } from './classify';
import { agenorms } from './agenorms';
import { sii } from './sii';
import { nalr } from './nalr';
import { wdrc } from './wdrc';
import { simulate } from './simulate';
import { cochlea } from './cochlea';

export const TOOLS: Tool[] = [slm, octave, dose, protector, listen, threshold, psychometric, tinnitus, classify, agenorms, sii, nalr, wdrc, simulate, cochlea];
export const toolById = (id: string): Tool | undefined => TOOLS.find((t) => t.id === id);
