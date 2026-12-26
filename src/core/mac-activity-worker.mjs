import {parentPort,workerData} from 'node:worker_threads';
import {readMacActivity} from './mac-activity.mjs';
import {discoverMacDesktop} from '../macos-host.mjs';
import {getMacWriter} from '../adapters/mac-owner.mjs';

// Only read OS-owned metadata. This worker has no app-server or queue client.
const {codexHome,helper}=workerData;
function scan(){
  try{
    const owner=discoverMacDesktop();
    if(!owner.mainBackendVerified)throw Error('no-main-backend');
    const result=readMacActivity({codexHome,verifyWriter:threadId=>
      !!getMacWriter({codexHome},helper,threadId,{...owner,identity:'read-only-observation'})});
    parentPort.postMessage(result);
  }catch{parentPort.postMessage({status:'unavailable',items:[],observedAt:Date.now()});}
}
scan();
setInterval(scan,10000);
