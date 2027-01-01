import {serveLocalStdio} from '../dist/index.js';
import {makeFixture} from './integrated-fixture.mjs';
const fixture=await makeFixture();try{await serveLocalStdio(fixture.factory);}finally{await fixture.close();}
