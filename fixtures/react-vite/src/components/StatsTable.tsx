import {metrics} from '../data/metrics'
import {Button} from './Button'
export function StatsTable(){
 return <section className="table"><div className="row"><h2>Team activity</h2><Button tone="primary" label="Continue"/></div>
 <table><thead><tr><th>Team</th><th>Requests</th><th>Projects</th></tr></thead><tbody>
 {metrics.map(([team,count,projects])=><tr key={team}><td>{team}</td><td>{count}</td><td>{projects}</td></tr>)}
 </tbody></table></section>
}
