import {t,dateText} from './i18n';
export type MacCatalog={status:'available'|'unavailable';observedAt:number;items:{threadId:string;title:string|null;modelId:string|null;updatedAt:number|null}[]};
/** Metadata only: no live status inference and deliberately no session actions. */
export default function MacSessionCatalog({catalog,privacy}:{catalog?:MacCatalog;privacy:boolean}){
 return <section className="panel mac-session-catalog">
  <h2>{t('Recent session records')}</h2>
  <p className="caption">{t('Read-only local metadata, not live session status. No manual session actions are available here.')}</p>
  {catalog?.observedAt ? <p className="caption">{t('Catalog observed at')} {dateText(catalog.observedAt)}</p>:null}
  {catalog?.status!=='available'?<p role="status">{t('Session catalog unavailable')}</p>:!catalog.items.length?<p role="status">{t('No recent session records')}</p>:<div className="thread-list">{catalog.items.map(item=><article className="thread" key={item.threadId}><span className="thread-icon" aria-hidden="true">↳</span><div className="thread-main"><h3>{privacy?t('Private task'):item.title||t('Title unavailable')}</h3><div className="thread-meta"><span>{item.modelId||t('Model unavailable')}</span><span>{t('Record updated')} {item.updatedAt?dateText(item.updatedAt):t('Unavailable')}</span></div></div></article>)}</div>}
 </section>;
}
