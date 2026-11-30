import { useSimulation } from "./useSimulation";
import { NetworkView } from "./NetworkView";

export function App() {
  const { devices, links, positions } = useSimulation();

  return (
    <main>
      <h1>TTL: Time To Learn</h1>
      <NetworkView devices={devices} links={links} positions={positions} />
    </main>
  );
}
