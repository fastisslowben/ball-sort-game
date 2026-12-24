import { questionProcessor } from './questionProcessor';
import { curtainProcessor } from './curtainProcessor';
import { frozenProcessor } from './frozenProcessor';
import { vineProcessor } from './vineProcessor';
import { limitOutProcessor } from './limitOutProcessor';
import { magnetProcessor } from './magnetProcessor';
import { cookieProcessor } from './cookieProcessor';
import type { IGamePostProcessor } from './types';

export const POST_PROCESSORS: IGamePostProcessor[] = [
  vineProcessor, curtainProcessor, frozenProcessor, limitOutProcessor, magnetProcessor, questionProcessor, cookieProcessor,
];
export { questionProcessor, curtainProcessor, frozenProcessor, vineProcessor, limitOutProcessor, magnetProcessor, cookieProcessor };
export type { IGamePostProcessor };
