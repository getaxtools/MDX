/** Code loaded the first time it is needed; after a failed load the next request tries again. */
export class LazyModule<T> {
  readonly #importModule: () => Promise<T>;
  #loading: Promise<T> | undefined;
  #loaded: T | undefined;

  constructor(importModule: () => Promise<T>) {
    this.#importModule = importModule;
  }

  get loaded(): T | undefined {
    return this.#loaded;
  }

  load(): Promise<T> {
    this.#loading ??= this.#importModule().then(
      (loaded) => {
        this.#loaded = loaded;
        return loaded;
      },
      (error: unknown) => {
        this.#loading = undefined;
        throw error;
      },
    );
    return this.#loading;
  }
}
