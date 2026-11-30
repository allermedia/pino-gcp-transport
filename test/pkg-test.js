import { createRequire } from 'node:module';
import fs from 'node:fs/promises';

const nodeRequire = createRequire(import.meta.url);

const pkg = nodeRequire('../package.json');

describe('package', () => {
  it('has exported files', async () => {
    expect((await fs.stat(pkg.main)).isFile(), pkg.main).to.be.true;
    expect((await fs.stat(pkg.types)).isFile(), pkg.types).to.be.true;

    for (const [r, v] of Object.entries(pkg.exports)) {
      for (const [k, p] of Object.entries(v)) {
        expect((await fs.stat(p)).isFile(), `exports/${r}/${k} ${p}`).to.be.true;
      }
    }
  });

  it('is published as ESM only', () => {
    expect(pkg.main, 'main').to.match(/^\.\/src\/.+\.js$/);

    for (const [r, v] of Object.entries(pkg.exports)) {
      expect(v, `exports/${r}`).to.not.have.property('require');
    }

    expect(pkg.files).to.not.include('lib');
  });

  it('requires node 22 or later', () => {
    expect(pkg.engines.node).to.equal('>=22');
  });

  it('accepts sonic-boom 4 and 5 as peer dependency', () => {
    expect(pkg.peerDependencies['sonic-boom']).to.equal('4.x || 5.x');
  });

  it('is developed against sonic-boom 5', () => {
    expect(pkg.devDependencies['sonic-boom']).to.match(/^\^5\./);
  });
});
