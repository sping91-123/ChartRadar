// Interactive, development-only alternative to creating a long-lived service-account key.
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { readFile } from "node:fs/promises";
import { fcmPayload, fcmRetrySeconds } from "../src/lib/server/firebaseMessaging.ts";

export async function cliReplaySender(project, packagePath, {validateOnly=false}={}) {
  const configPath=resolve(process.cwd(),"android/app/google-services.json");
  const config = JSON.parse(await readFile(configPath, "utf8"));
  const devApp = config.client?.find(row =>
    row.client_info?.android_client_info?.package_name === "com.staronlabs.chartradar.eventdev"
  );
  if (!devApp || config.project_info?.project_id !== project) throw Error("Development Android project mismatch");

  const require = createRequire(import.meta.url);
  const cli = require(packagePath);
  const registered = await cli.apps.list("ANDROID", { project, nonInteractive: true });
  if (!registered.some(row => row.appId === devApp.client_info.mobilesdk_app_id && row.projectId === project)) {
    throw Error("Development app not registered");
  }

  const cliRequire = createRequire(require.resolve(packagePath + "/package.json"));
  const { Client } = cliRequire("./lib/apiv2");
  const fcm = new Client({ urlPrefix: "https://fcm.googleapis.com" });
  return async message => {
    const response = await fcm.post(`/v1/projects/${project}/messages:send`, {...fcmPayload(message),...(validateOnly?{validate_only:true}:{})}, {
      timeout: 15000,
      retryCodes: [],
      resolveOnHTTPError: true,
      skipLog: { body: true, resBody: true, queryParams: true }
    });
    if (response.status !== 200) {
      throw Object.assign(Error(`FCM HTTP ${response.status} provider response`), { httpStatus: response.status, retrySeconds:fcmRetrySeconds(response.response.headers.get("retry-after")) });
    }
    return response.body;
  };
}
