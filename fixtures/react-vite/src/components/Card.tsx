type Props = { title:string; amount:string; trend:string; variant:'regular'|'compact' }
export function Card({title,amount,trend,variant}:Props){
 return <article className={'card '+variant} aria-label={title}>
  <h2>{title}</h2>
  <div className="reading"><strong>{amount}</strong><span>{trend}</span></div>
  <p>vs. last month</p>
 </article>
}
