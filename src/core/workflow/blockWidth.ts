const BLOCK_WIDTH = 150;
// At the 10 px of the port names.
const PORT_CHAR_WIDTH = 6;

// Ports sit at even intervals, so a block needs room for its longest name in every
// interval, and one more for the two ends. One port shows no name.
function widthForPorts(ports: { name: string }[]): number {
  if (ports.length < 2) return 0;
  return (ports.length + 1) * Math.max(...ports.map((port) => port.name.length)) * PORT_CHAR_WIDTH;
}

export function blockWidth(inputs: { name: string }[], outputs: { name: string }[]): number {
  return Math.max(BLOCK_WIDTH, widthForPorts(inputs), widthForPorts(outputs));
}
