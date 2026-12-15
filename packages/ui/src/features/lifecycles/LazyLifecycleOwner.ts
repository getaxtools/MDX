import { LazyModule } from '../lazy-panels/LazyModule';
import type { LifecycleOwner } from './Lifecycles';

export interface LazyLifecycleOwnerOptions<Code> {
  readonly id: string;
  readonly loadCode: () => Promise<Code>;
  /** Builds what runs from the loaded code and returns what stops it, writing what it still holds. */
  readonly startWith: (code: Code) => () => void | Promise<void>;
  readonly onLoadFailed: (error: unknown) => void;
}

/**
 * An owner whose code loads on its first start. A stop or a new start that arrives while the code
 * loads wins over that load, and a failed load is tried again at the next start. Stopping waits for
 * whatever the started code still has to write, and for a load that is on its way, so that a caller
 * waiting on the stop is not told it has ended while the code is still arriving.
 */
export class LazyLifecycleOwner<Code> implements LifecycleOwner {
  readonly id: string;
  readonly #code: LazyModule<Code>;
  readonly #options: LazyLifecycleOwnerOptions<Code>;
  #startCount = 0;
  #stopRunning: (() => void | Promise<void>) | undefined;
  #loading: Promise<void> | undefined;

  constructor(options: LazyLifecycleOwnerOptions<Code>) {
    this.id = options.id;
    this.#code = new LazyModule(options.loadCode);
    this.#options = options;
  }

  start(): void {
    void this.#endRunning();
    const loaded = this.#code.loaded;
    if (loaded !== undefined) {
      this.#stopRunning = this.#options.startWith(loaded);
      return;
    }
    const start = this.#startCount;
    const loading = this.#code.load().then(
      (code) => {
        if (start === this.#startCount) this.#stopRunning = this.#options.startWith(code);
      },
      (error: unknown) => {
        if (start === this.#startCount) this.#options.onLoadFailed(error);
      },
    );
    const pending: Promise<void> = loading.finally(() => {
      if (this.#loading === pending) this.#loading = undefined;
    });
    this.#loading = pending;
  }

  stop(): void | Promise<void> {
    return this.#endRunning();
  }

  /**
   * A new start drops whatever the old code was still writing, because it is replaced by the code
   * starting now; only a caller that stops for good waits on what comes back.
   */
  #endRunning(): void | Promise<void> {
    this.#startCount += 1;
    const stopRunning = this.#stopRunning;
    this.#stopRunning = undefined;
    const loading = this.#loading;
    const stopping = stopRunning?.();
    if (!loading) return stopping;
    return Promise.all([loading, stopping]).then(() => undefined);
  }
}
