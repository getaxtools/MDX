import { checkWebAddress } from './webAddressEntry';

/** Each waiting address gets its own question, so a flood of requests is cut off here. */
const MAX_WAITING_ADDRESSES = 8;

/** Web addresses from outside the window, waiting one at a time for the user's Open or Cancel. */
export class WebAddressConfirmations {
  private readonly waiting: string[] = [];

  /** Keeps the openable addresses not already waiting; says whether any was added. */
  offer(addresses: readonly unknown[]): boolean {
    const countBefore = this.waiting.length;
    for (const address of addresses) {
      if (this.waiting.length === MAX_WAITING_ADDRESSES) break;
      if (typeof address !== 'string' || this.waiting.includes(address)) continue;
      if (checkWebAddress(address).isOpenable) this.waiting.push(address);
    }
    return this.waiting.length > countBefore;
  }

  current(): string | undefined {
    return this.waiting[0];
  }

  /** Removes the address being asked about, for Open or Cancel. */
  takeCurrent(): string | undefined {
    return this.waiting.shift();
  }
}
