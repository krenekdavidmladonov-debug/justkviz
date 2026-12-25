import type { ResultRow } from '../leaderboard/types';

export function FinalStandingsTable({ rows }: { rows: readonly ResultRow[] }) {
  return <table>
    <caption>Konečné pořadí</caption>
    <thead><tr><th scope="col">Pořadí</th><th scope="col">Tým</th><th scope="col">Body</th></tr></thead>
    <tbody>{rows.map((row, index) => <tr key={index}>
      <td>{row.rank}.</td><th scope="row">{row.teamName}</th><td>{(row.halfPoints / 2).toLocaleString('cs-CZ')}</td>
    </tr>)}</tbody>
  </table>;
}
