'use strict'

const {describe, it, afterEach, mock} = require('node:test')
const assert = require('node:assert/strict')
const EventEmitter = require('node:events')
const secretMgr = require('../../src/aws-secrets.js')
const {freshConnector, silentLogger} = require('../helpers.js')

// loading drivers is slow: keep it out of the per-test timeout
require('mongodb')
require('promise-mysql')
require('redis')

// Before v8, a failing secret lookup left init() pending forever: these tests time out if that regresses
describe('init() with a failing secret', () => {
  afterEach(() => mock.restoreAll())

  const configs = {
    mongo: {connectionString: 'mongodb://10.0.0.1:27017/wtb', secret: 'invalidSecret'},
    mysql: {name: 'cms', connectionString: 'mysql://10.0.0.1:3306/cms', secret: 'invalidSecret'},
    redis: {name: 'cache', connectionString: 'redis://10.0.0.1:6379', secret: 'invalidSecret'}
  }

  for (const [type, cfg] of Object.entries(configs)){
    it(`rejects for ${type}`, async () => {
      mock.method(secretMgr, 'getSecret', async () => { throw new Error('AccessDenied') })
      const db = freshConnector()

      await assert.rejects(db.init([cfg], {logger: silentLogger}), /error building connection URI/)
    })
  }
})

describe('init() config validation', () => {
  it('rejects a mongoose config without a mongoose instance', async () => {
    const db = freshConnector()
    await assert.rejects(
      db.init([{connectionString: 'mongodb://10.0.0.1:27017/wtb', mongoose: true}], {logger: silentLogger}),
      /Mongoose object must be provided/
    )
  })

  it('rejects a mongo config without db name', async () => {
    const db = freshConnector()
    await assert.rejects(
      db.init([{connectionString: 'mongodb://10.0.0.1:27017'}], {logger: silentLogger}),
      /No DB name in connection string or config/
    )
  })

  it('close() resolves when nothing was opened', async () => {
    const db = freshConnector()
    await db.init([], {logger: silentLogger})
    await db.close()
  })
})

// mimics mongoose >= 7: promise-only API, a callback argument is rejected
function fakeMongoose({connectError, openDelay = 0} = {}){
  const connection = new EventEmitter()
  return {
    connection,
    connectCalls: 0,
    disconnectCalls: 0,
    opened: false,
    connect(){
      this.connectCalls++
      if (connectError)
        return Promise.reject(connectError)
      return new Promise(resolve => setTimeout(() => {
        this.opened = true
        connection.emit('open')
        resolve(this)
      }, openDelay))
    },
    disconnect(...args){
      if (args.length)
        throw new Error('Mongoose.prototype.disconnect() no longer accepts a callback')
      this.disconnectCalls++
      return Promise.resolve()
    }
  }
}

describe('Mongoose', () => {
  const cfg = {name: 'backoffice', connectionString: 'mongodb://10.0.0.1:27017/backoffice', mongoose: true}

  it('connects and disconnects with a promise-only mongoose', async () => {
    const mongoose = fakeMongoose()
    const db = freshConnector()

    await db.init([{...cfg}], {logger: silentLogger, mongoose})
    assert.equal(mongoose.connectCalls, 1)

    await db.close()
    assert.equal(mongoose.disconnectCalls, 1)

    await db.close()
    assert.equal(mongoose.disconnectCalls, 1, 'second close() must not disconnect again')
  })

  // without handling the promise returned by connect(), the rejection is unhandled and crashes the process
  it('rejects when the initial connection fails', async () => {
    const mongoose = fakeMongoose({connectError: new Error('ECONNREFUSED')})
    const db = freshConnector()

    await assert.rejects(
      db.init([{...cfg}], {logger: silentLogger, mongoose}),
      /Mongoose\/backoffice connection error: ECONNREFUSED/
    )
  })
})

describe('init() failure', () => {
  afterEach(() => mock.restoreAll())

  it('rejects only once every connection has settled, so close() releases them all', async () => {
    mock.method(secretMgr, 'getSecret', async () => { throw new Error('AccessDenied') })
    const mongoose = fakeMongoose({openDelay: 50})
    const db = freshConnector()

    await assert.rejects(
      db.init([
        {name: 'backoffice', connectionString: 'mongodb://10.0.0.1:27017/backoffice', mongoose: true},
        {name: 'cms', connectionString: 'mysql://10.0.0.1:3306/cms', secret: 'invalidSecret'}
      ], {logger: silentLogger, mongoose}),
      /error building connection URI/
    )
    assert.equal(mongoose.opened, true, 'init() rejected before the pending connection settled')

    await db.close()
    assert.equal(mongoose.disconnectCalls, 1)
  })
})

describe('mongodb driver', () => {
  // GHSA-qmhq-mh7j-xr7c (SRV target redirect) is fixed from mongodb 7.8.0
  it('resolves to a version patched against GHSA-qmhq-mh7j-xr7c', () => {
    const {version} = require('mongodb/package.json')
    const [major, minor] = version.split('.').map(Number)
    assert.ok(major > 7 || (major === 7 && minor >= 8), `mongodb ${version} is vulnerable, need >= 7.8.0`)
  })
})
