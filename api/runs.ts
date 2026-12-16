import { createRunsHandler } from '../server/runs.js';

const handler = createRunsHandler();

export const GET = handler;
export const POST = handler;
export const DELETE = handler;

export const maxDuration = 30;
