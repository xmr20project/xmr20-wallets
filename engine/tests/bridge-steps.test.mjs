// What the wallet signs when a person bridges or migrates (engine/token/token-format.js: the website wallet and the CLI).
//   node --test engine/tests/bridge-steps.test.mjs
import {createPrivateFormat} from '../token/token-format.js';import {bridgeSteps} from './helpers/bridge-steps.mjs';
bridgeSteps(createPrivateFormat);
