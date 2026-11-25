declare module "pg" {
  export class Pool {
    constructor(config?: { connectionString?: string; max?: number });
    end(cb?: (err?: Error) => void): Promise<void>;
  }

  export class Client {
    connection?: { stream?: { destroy(): void } };
    end(cb?: (err?: Error) => void): Promise<void>;
  }
}
