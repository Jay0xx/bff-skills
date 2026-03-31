type ActionHandler = (...args: any[]) => unknown;
type OptionParser = (value: string) => unknown;

export class Command {
  private readonly commands: Map<string, ActionHandler> = new Map();
  private readonly optionParsers: Map<string, OptionParser> = new Map();
  private currentCommand: string | null = null;
  private currentOptions: Record<string, unknown> = {};

  name(_name: string): Command {
    return this;
  }

  description(_description: string): Command {
    return this;
  }

  version(_version: string): Command {
    return this;
  }

  command(name: string): Command {
    this.currentCommand = name;
    return this;
  }

  option(flag: string, _description?: string, _parser?: (value: string) => unknown): Command {
    const key = flag
      .replace(/^--/, "")
      .replace(/ <.*$/, "")
      .replace(/-([a-z])/g, (_, letter: string) => letter.toUpperCase());
    if (_parser) {
      this.optionParsers.set(key, _parser);
    }
    if (!(key in this.currentOptions)) {
      this.currentOptions[key] = undefined;
    }
    return this;
  }

  action(handler: ActionHandler): Command {
    if (!this.currentCommand) {
      throw new Error("No command defined before action()");
    }
    this.commands.set(this.currentCommand, handler);
    this.currentCommand = null;
    return this;
  }

  async parseAsync(argv: string[]): Promise<void> {
    const args = argv.slice(2);
    const commandName = args[0];
    const handler = commandName ? this.commands.get(commandName) : undefined;
    if (!handler) {
      throw new Error(`Unknown command: ${commandName ?? "<none>"}`);
    }

    const options: Record<string, unknown> = {};
    for (let index = 1; index < args.length; index++) {
      const arg = args[index];
      if (!arg.startsWith("--")) continue;

      const [rawKey, rawValue] = arg.slice(2).split("=", 2);
      const normalizedKey = rawKey.replace(/-([a-z])/g, (_, letter: string) => letter.toUpperCase());
      let value: string | boolean = true;
      if (rawValue !== undefined) {
        value = rawValue;
      } else if (index + 1 < args.length && !args[index + 1].startsWith("--")) {
        value = args[index + 1];
        index += 1;
      }

      const parser = this.optionParsers.get(normalizedKey);
      if (typeof value === "string" && parser) {
        options[normalizedKey] = parser(value);
      } else {
        options[normalizedKey] = value;
      }
    }

    await handler(options);
  }
}
