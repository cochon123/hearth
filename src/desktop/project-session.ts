import type { HearthProjectRecord } from "./project-io";

export class ProjectSession {
  current: HearthProjectRecord | null = null;
  private chain: Promise<unknown> = Promise.resolve();

  enqueue<T>(task: () => Promise<T>): Promise<T> {
    const run = this.chain.then(task, task);
    this.chain = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  flush(): Promise<void> {
    return this.enqueue(async () => undefined);
  }

  get(): Promise<HearthProjectRecord | null> {
    return this.enqueue(async () => this.current);
  }

  replaceCurrent(next: HearthProjectRecord | null): Promise<HearthProjectRecord | null> {
    return this.enqueue(async () => {
      this.current = next;
      return next;
    });
  }
}
