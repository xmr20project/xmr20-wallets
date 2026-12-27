// What the extension signs when a person bridges or migrates (extension/src/token-format.js). The cases are the engine's.
import {createPrivateFormat} from '../src/token-format.js';import {bridgeSteps} from '../../engine/tests/helpers/bridge-steps.mjs';
bridgeSteps(createPrivateFormat,{notice:false});
