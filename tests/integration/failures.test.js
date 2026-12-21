'use strict'

const {describe, it} = require('node:test')
const assert = require('node:assert/strict')
const {freshConnector, silentLogger, hasAwsEnv, UNREACHABLE_HOST} = require('../helpers.js')

describe('unreachable host', () => {
  const configs = {
    mongo: {connectionString: `mongodb://${UNREACHABLE_HOST}/wtb?serverSelectionTimeoutMS=1000`},
    mysql: {name: 'cms', connectionString: `mysql://user:pwd@${UNREACHABLE_HOST}/cms`},
    redis: {name: 'cache', connectionString: `redis://${UNREACHABLE_HOST}`}
  }

  for (const [type, cfg] of Object.entries(configs)){
    it(`rejects for ${type}`, async () => {
      const db = freshConnector()
      await assert.rejects(db.init([cfg], {logger: silentLogger}), /connection error/)
    })
  }

  it('keeps the redis socket error as the cause', async () => {
    const db = freshConnector()
    await assert.rejects(db.init([configs.redis], {logger: silentLogger}), /Redis\/cache connection error: .*ECONNREFUSED/)
  })
})

describe('AWS secret', {skip: hasAwsEnv ? false : 'AWS env vars not set (AWS_REGION + credentials)'}, () => {
  it('rejects for a secret that does not exist', async () => {
    const db = freshConnector()
    await assert.rejects(
      db.init([{
        name: 'cms',
        connectionString: `mysql://${UNREACHABLE_HOST}/cms`,
        secret: `node-db-connector-test-missing-${Date.now()}`
      }], {logger: silentLogger}),
      /error building connection URI: Error retrieving secret/
    )
  })
})
