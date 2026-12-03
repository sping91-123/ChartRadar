import {testPushReadiness} from "./event-radar-delivery.mjs";

const {local,missing}=testPushReadiness();
console.log(JSON.stringify({scope:"development-live-push",configurationReady:local && !missing.length,local,missing}));
process.exitCode=local && !missing.length?0:1;
