import { SprintMode } from './sprint.js';
import { BlitzMode } from './blitz.js';
import { SurvivalMode } from './survival.js';
import { CustomMode } from './custom.js';
import { VersusMode } from './versus.js';

export const MODES = { sprint: SprintMode, blitz: BlitzMode, survival: SurvivalMode, custom: CustomMode, versus: VersusMode };
export const RECORD_MODES = ['sprint', 'blitz', 'survival'];
export { formatTime } from './sprint.js';
