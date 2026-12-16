import { afterAll } from 'vitest';
import { closeBrowserOfThisWorker } from './WebApp';

afterAll(closeBrowserOfThisWorker);
