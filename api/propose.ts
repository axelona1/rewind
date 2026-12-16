export { POST } from '../server/propose.js';

// Keep the function alive long enough for a single Nexus call (up to 20 s).
export const maxDuration = 30;
