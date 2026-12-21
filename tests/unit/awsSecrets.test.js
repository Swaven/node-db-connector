'use strict'

const {describe, it, before, afterEach, mock} = require('node:test')
const assert = require('node:assert/strict')
const {SecretsManager} = require('@aws-sdk/client-secrets-manager')
const secretMgr = require('../../src/aws-secrets.js')

describe('aws-secrets getSecret', () => {
  before(() => {
    process.env.AWS_REGION ??= 'eu-west-1'
  })
  afterEach(() => mock.restoreAll())

  it('parses a JSON secret', async () => {
    mock.method(SecretsManager.prototype, 'send', async () => ({
      SecretString: '{"username":"u","password":"p"}'
    }))
    assert.deepEqual(await secretMgr.getSecret('json-secret'), {username: 'u', password: 'p'})
  })

  it('returns the raw string for a non-JSON secret', async () => {
    mock.method(SecretsManager.prototype, 'send', async () => ({SecretString: 'plain-text-secret'}))
    assert.equal(await secretMgr.getSecret('raw-secret'), 'plain-text-secret')
  })

  it('wraps AWS errors', async () => {
    mock.method(SecretsManager.prototype, 'send', async () => { throw new Error('ResourceNotFoundException') })
    await assert.rejects(
      secretMgr.getSecret('missing-secret'),
      /Error retrieving secret 'missing-secret': ResourceNotFoundException/
    )
  })
})
