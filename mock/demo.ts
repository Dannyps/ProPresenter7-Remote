/** The built-in demo: the real HTTP service talking to the mock engine in the page, no network. */
import { Pro7HttpService } from "../src/services/pro7-http";
import { MockEngine } from "./engine";
import { createHandler, handlerFetch } from "./handler";

export function createDemoService(): Pro7HttpService {
  const engine = new MockEngine({ autoplayMs: 8000 });
  engine.start();
  return new Pro7HttpService({
    baseUrl: "http://demo.invalid",
    fetch: handlerFetch(createHandler(engine)),
    imageMode: "blob",
  });
}
