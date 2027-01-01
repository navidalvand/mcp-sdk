import { fixtureFactory } from './transport-fixture.mjs';
import { serveLocalStdio } from '../dist-transport/transports.js';
serveLocalStdio(fixtureFactory);
