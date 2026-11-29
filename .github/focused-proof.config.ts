import config from '../config/testing/vitest.config';

// The runner validates this literal file path before starting Vitest.
export default { ...config, test: { ...config.test, include: [process.env.FOCUSED_PROOF_FILE!] } };
