// The Workloads card (D44): a plain table that says in words what `kubectl get statefulset,deploy,hpa,cronjob` shows.
import { workloadRows } from "./workloads.js";

export default function WorkloadsCard({ data }) {
  const rows = workloadRows(data, Date.parse(data.generatedAt));
  return (
    <section className="ops-card ops-span-6 ops-workloads" aria-labelledby="ops-workloads">
      <h2 id="ops-workloads">Workloads</h2>
      <table>
        <thead>
          <tr>
            <th scope="col">Part</th>
            <th scope="col">Kind</th>
            <th scope="col">Ready</th>
            <th scope="col">What it means</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.part}>
              <th scope="row">{row.part}</th>
              <td>{row.kind}</td>
              <td>{row.ready}</td>
              <td>{row.meaning}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}
