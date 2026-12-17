export type ExactKeys<
  K extends string | number | symbol,
  T extends Record<K, any> & Record<Exclude<keyof T, K>, never>
> = T;
export type AllKeys<
  K extends string | number | symbol,
  T extends Partial<Record<K, any>> & Record<Exclude<keyof T, K>, never>
> = T & Record<Exclude<K, keyof T>, undefined>;
export type Solve<T> = T extends object ? { [K in keyof T]: T[K] } : T;

export function basename(path: string) {
  return path.substring(path.lastIndexOf("/") + 1);
}

export function validateIllustUrl(url: string | URL) {
  if (typeof url === "string") {
    url = new URL(url);
  }
  if (url.hostname !== "www.pixiv.net") return false;

  const splittedPath = url.pathname.split("/");
  if (splittedPath[1] !== "artworks") return false;

  const num = Number(splittedPath[2]);

  return !isNaN(num) && num > 0;
}

interface LinkedListNode<T> {
  next?: LinkedListNode<T>;
  value: T;
}

class Queue<T> {
  #first?: LinkedListNode<T>;
  #last?: LinkedListNode<T>;
  #length: number = 0;

  push(a: T) {
    const node = { value: a };
    if (this.#last) this.#last.next = node;
    else this.#first = node;
    this.#last = node;
    this.#length++;
  }

  popfirst() {
    if (this.#first) {
      const { value } = this.#first;
      this.#first =
        this.#first === this.#last
          ? (this.#last = undefined)
          : this.#first.next;
      this.#length--;
      return { value };
    }
  }

  shift() {
    return this.popfirst()?.value;
  }

  get length() {
    return this.#length;
  }
}

class Token<F extends () => unknown = () => void> {
  #released = false;
  #onRelease: F;
  constructor(onRelease: F) {
    this.#onRelease = onRelease;
  }

  release() {
    if (!this.#released) {
      this.#released = true;
      return this.#onRelease();
    }
  }
}

type Resolver<T = void> = (value: T | PromiseLike<T>) => void;
class QueuedMutex<
  Q extends {
    push: (a: Resolver) => unknown;
    shift: () => Resolver | undefined;
  },
> {
  #locked: boolean = false;
  #queue: Q;

  constructor(queueConstructor: { new (): Q }) {
    this.#queue = new queueConstructor();
  }

  async lock(timeout?: number): Promise<Token> {
    const token = new Token(() => this.#unlock());

    if (this.#locked) {
      return new Promise((resolve, reject) => {
        if (typeof timeout === "number")
          setTimeout(reject, timeout, new Error("Acquiring lock timeout."));
        this.#queue.push(() => resolve(token));
      });
    } else {
      this.#locked = true;
      return Promise.resolve(token);
    }
  }

  #unlock() {
    this.#locked = false;
    this.#queue.shift()?.();
  }
}

class Mutex extends QueuedMutex<Queue<Resolver>> {
  constructor() {
    super(Queue);
  }
}

export class Semaphore {
  #lock = new Mutex();
  #count: number;
  #queue = new Queue<Resolver>();

  constructor(count: number) {
    if (Number.isInteger(count) && count > 0) this.#count = count;
    else throw new Error("count must be an integer larger than 0");
  }

  async acquire(): Promise<Token> {
    const token = new Token(() => this.#release());
    const lock = await this.#lock.lock();
    if (this.#count > 0) {
      this.#count--;
      lock.release();
      return Promise.resolve(token);
    } else {
      return new Promise((resolve) => {
        this.#queue.push(() => resolve(token));
        lock.release();
      });
    }
  }

  #release(): void {
    this.#lock.lock().then((lock) => {
      const next = this.#queue.shift();
      if (next) {
        lock.release();
        next();
      } else {
        this.#count++;
        lock.release();
      }
    });
  }
}
