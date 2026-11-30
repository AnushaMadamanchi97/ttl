import { Network } from "../engine/topology";

// 2 computers + a switch on one subnet, a router, and 1 computer on a
// second subnet — enough topology to show a switch learning MACs and a
// router forwarding between subnets.
export function createDemoNetwork(): Network {
  const network = new Network();

  const pcA = network.addDevice("computer", "PC-A");
  const pcB = network.addDevice("computer", "PC-B");
  const switch1 = network.addDevice("switch", "Switch-1", 3);
  const router1 = network.addDevice("router", "Router-1", 2);
  const pcC = network.addDevice("computer", "PC-C");

  network.connect(pcA.interfaces[0], switch1.interfaces[0]);
  network.connect(pcB.interfaces[0], switch1.interfaces[1]);
  network.connect(switch1.interfaces[2], router1.interfaces[0]);
  network.connect(router1.interfaces[1], pcC.interfaces[0]);

  network.setIpAddress(pcA.interfaces[0], "10.0.0.2/24");
  network.setIpAddress(pcB.interfaces[0], "10.0.0.3/24");
  network.setIpAddress(router1.interfaces[0], "10.0.0.1/24");
  network.setIpAddress(router1.interfaces[1], "10.0.1.1/24");
  network.setIpAddress(pcC.interfaces[0], "10.0.1.2/24");

  network.setDefaultGateway(pcA.interfaces[0], "10.0.0.1");
  network.setDefaultGateway(pcB.interfaces[0], "10.0.0.1");
  network.setDefaultGateway(pcC.interfaces[0], "10.0.1.1");

  return network;
}
