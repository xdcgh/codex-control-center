import { t, dateText } from './i18n';

type Project = {
  threadId: string;
  title: string | null;
  project: string | null;
  modelId: string | null;
  startedAt: number | null;
  updatedAt: number | null;
  status: 'running' | 'unknown';
};
export type MacActivityState = {
  status: 'available' | 'partial' | 'unavailable';
  observedAt: number;
  items: Project[];
};
const fresh = (activity: MacActivityState, now: number) =>
  activity.observedAt > 0 && activity.observedAt <= now+5000 && now-activity.observedAt <= 45000;

export function observedCounts(activity: MacActivityState | undefined, now: number) {
  if (!activity || activity.status==='unavailable' || !fresh(activity,now)) return { running: undefined };
  const n = activity.items.filter(item=>item.status==='running').length;
  return { running: n || activity.status==='available' ? n : undefined };
}

type Props = {activity?:MacActivityState;privacy:boolean;now:number;compact?:boolean;mini?:boolean;
  heading?:boolean;onPrivacy?:()=>void};

export default function MacActivity({activity,privacy,now,compact=false,mini=false,onPrivacy,heading=true}:Props) {
  const stale = !!activity && !fresh(activity,now);
  const items = activity?.status==='unavailable' ? [] : activity?.items??[];
  const name = (item: Project,index: number) => privacy ? `${t('Project')} ${index+1}`
    : item.project || item.title || t('Unbound project');
  if (mini) {
    const counts=observedCounts(activity,now);
    const index=items.findIndex(x=>x.status==='running');
    return <div className="mac-mini">
      <div>{t('Observed running')} <b>{counts.running??'—'}</b>{activity?.status==='partial'?' · '+t('Partial coverage'):''}</div>
      <p className="mac-truncate">{!stale && index>=0 ? name(items[index],index) : t('No active project confirmed')}</p>
    </div>;
  }
  const hint = stale ? 'Observation expired; refresh required.' :
    activity?.status==='available' ? 'Read-only observations, not guaranteed real-time status.' :
    activity?.status==='partial' ? 'Partial activity coverage; other sessions may be active.' :
    'Activity source unavailable. Recent records below do not indicate current activity.';
  return <section className="mac-activity">
    {heading&&<h2>{t('Observed project activity')}</h2>}
    <div className="mac-activity-summary">
      <p className="caption">{t(hint)} {activity?.observedAt ? t('Observed at')+' '+dateText(activity.observedAt) : ''}</p>
      {onPrivacy ? <button disabled={!items.length} onClick={onPrivacy}>{t(privacy?'Show project names':'Hide project names')}</button>
        : privacy&&<p className="mac-privacy-hint">{t('Project names are hidden. Turn off Privacy mode in Settings to show names.')}</p>}
    </div>
    {!items.length && !stale && activity?.status==='available'&&<p>{t('No activity observed in this source')}</p>}
    <div className="thread-list">{items.slice(0,compact?3:50).map((item,index)=>{
      const running = !stale && item.status==='running';
      const title=name(item,index);
      const elapsed=running && item.startedAt && now>=item.startedAt ?
        `${Math.floor((now-item.startedAt)/60000)} ${t('min observed')}` : null;
      return <article className="thread mac-project" key={item.threadId}>
        <div className="thread-main">
          <h3 className="mac-truncate">{title}</h3>
          {!privacy&&item.title&&item.title!==title&&<p className="caption mac-truncate">{item.title}</p>}
          <div className="thread-meta">
            <span className="pill">{t(running?'Observed running':'Status unknown')}</span>
            {item.modelId&&<span>{item.modelId}</span>}
            {elapsed&&<span>{elapsed}</span>}
          </div>
        </div>
      </article>;
    })}</div>
  </section>;
}
