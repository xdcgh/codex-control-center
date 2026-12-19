import {t,numberText} from './i18n';
export type MacRecoveryState={available:boolean;enabled:boolean;reason:string;tracked:number;waiting:number;pending:number;confirmed:number;attention:number};
export function MacRecovery({state,onEnabled}:{state:MacRecoveryState;onEnabled?:(enabled:boolean)=>void}){
 return <section className="panel mac-recovery"><h2>{t('macOS automatic recovery')}</h2>
 <p className="caption">{t('Only local root tasks already owned by Desktop and observed after enabling are eligible. Recovery requires restored quota and no pause, pending approval or queued request. Enqueue acknowledgement is not confirmation that the original session continued.')}</p>
 <p className="caption">{t('Session records remain metadata, not live task status. Manual forced recovery is unavailable.')}</p>
 {onEnabled&&<p className="caption">{t('Off when the background service starts. Disabling stops new submissions, not messages already queued.')}</p>}
 {onEnabled?<label className="setting"><span>{t('Automatic recovery')}</span><input type="checkbox" disabled={!state.available} checked={state.enabled} onChange={event=>onEnabled(event.target.checked)}/></label>:<p>{state.enabled?t('Enabled'):t('Paused')}</p>}
 <div className="thread-meta">{([['tracked','Tracked tasks'],['waiting','Waiting for quota'],['pending','Pending confirmation'],['confirmed','Confirmed continuation'],['attention','Needs review']] as const).map(([key,label])=><span key={key}>{t(label)} <b>{typeof state[key]==='number'&&Number.isFinite(state[key])?numberText(state[key]):t('Unavailable')}</b></span>)}</div>
 </section>;
}
