import { LazyModule } from '../lazy-panels/LazyModule';
import type { LifecycleOwner } from './Lifecycles';

export interface LazyLifecycleOwnerOptions<Code> {
  readonly id: string;
  readonly loadCode: () => Promise<Code>;
  /** Builds what runs from the loaded code and returns what stops it. */
  readonly startWith: (code: Code) => () => void;
  readonly onLoadFailed: (error: unknown) => void;
}

/**
 * An owner whose code loads on its first start. A stop or a new start that arrives while the code
 * loads wins over that load, and a failed load is tried again at the next start.
 */
export class LazyLifecycleOwner<Code> implements LifecycleOwner {
  readonly id: string;
  readonly #code: LazyModule<Code>;
  readonly #options: LazyLifecycleOwnerOptions<Code>;
  #startCount = 0;
  #stopRunning: (() => void) | undefined;

  constructor(options: LazyLifecycleOwnerOptions<Code>) {
    this.id = options.id;
    this.#code = new LazyModule(options.loadCode);
    this.#options = options;
  }

  start(): void {
    this.stop();
    const loaded = this.#code.loaded;
    if (loaded !== undefined) {
      this.#stopRunning = this.#options.startWith(loaded);
      return;
    }
    const start = this.#startCount;
    void this.#code.load().then(
      (code) => {
        if (start === this.#startCount) this.#stopRunning = this.#options.startWith(code);
      },
      (error: unknown) => {
        if (start === this.#startCount) this.#options.onLoadFailed(error);
      },
    );
  }

  stop(): void {
    this.#startCount += 1;
    const stopRunning = this.#stopRunning;
    this.#stopRunning = undefined;
    stopRunning?.();
  }
}
