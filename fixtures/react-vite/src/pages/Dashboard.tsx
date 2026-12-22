import {Card} from '../components/Card'
import {StatsTable} from '../components/StatsTable'
import {Button} from '../components/Button'
import {Modal} from '../components/Modal'
export function Dashboard(){
 return <>
  <div className="heading"><div><small>Studio / Activity</small><h1>Overview</h1></div><Modal/></div>
  <section className="grid" aria-label="Metrics">
   <Card title="Monthly requests" amount="2,846" trend="+12%" variant="regular" />
   <Card title="Active projects" amount="32" trend="+8%" variant="regular" />
   <Card title="Review queue" amount="14" trend="−3%" variant="compact" />
  </section>
  <StatsTable/>
  <footer><span>All changes are local to this sample.</span><Button tone="secondary" label="Continue"/></footer>
 </>
}
