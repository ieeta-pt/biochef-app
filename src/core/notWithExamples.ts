// Tools that the example data of the editor does not suit, so Explore does not offer to try them:
// each takes the example of its type and stops with an error, or wants a file the examples do not
// have. The list ends the day each recipe brings an example of its own.
//
// seqtk.telo runs on the example, finds nothing and ends with a code the browser cannot read, so
// the editor says it failed. It stays here until the browser is told the code a tool ended with.
export const NOT_WITH_EXAMPLES: ReadonlySet<string> = new Set([
  'bcftools.call',
  'bcftools.call.consensus',
  'bcftools.roh',
  'coreutils.cut',
  'dwgsim.simulate',
  'dwgsim.simulate.vcf',
  'dwgsim.simulate.regions',
  'fasttree.build.from.tree',
  'fasttree.build.constrained',
  'fasttree.build.with.transition.matrix',
  'ivar.getmasked',
  'jq.from.file',
  'mummer4.show.coords',
  'prodigal.predict',
  'sed.from.file',
  'wgsim.simulate',
  'seqtk.telo',
]);
