import { ESLint } from 'eslint';
import { relative } from 'node:path';
import { expect, test } from 'vitest';

test('skills have no undefined references', async () => {
    const eslint = new ESLint({ overrideConfigFile: 'eslint.config.js' });
    const results = await eslint.lintFiles([
        'src/agent/library/skills.js',
        'src/agent/library/skills/*.js',
    ]);
    const errors = results.flatMap(({ filePath, messages }) =>
        messages
            .filter(({ ruleId }) => ruleId === 'no-undef')
            .map(({ line, message }) =>
                `${relative(process.cwd(), filePath)}:${line}:${message}`),
    );

    expect(errors, errors.join('\n')).toEqual([]);
});
