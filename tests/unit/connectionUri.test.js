'use strict'

const {describe, it, afterEach, mock} = require('node:test')
const assert = require('node:assert/strict')
const secretMgr = require('../../src/aws-secrets.js')
const ConnectionURI = require('../../src/connectionUri.js')

describe('ConnectionURI.parse', () => {
  afterEach(() => mock.restoreAll())

  it('parses a mongodb connection string', async () => {
    const cs = 'mongodb://user:pwd@10.0.0.1:27017/wtb?readPreference=primary'
    const uri = await ConnectionURI.parse({connectionString: cs})

    assert.equal(uri.protocol, 'mongodb')
    assert.equal(uri.username, 'user')
    assert.equal(uri.password, 'pwd')
    assert.equal(uri.host, '10.0.0.1:27017')
    assert.equal(uri.authdb, 'wtb')
    assert.equal(uri.options, 'readPreference=primary')
    assert.equal(uri.toString(), cs)
  })

  it('parses a mongodb+srv connection string without credentials', async () => {
    const cs = 'mongodb+srv://cluster.example.net/wtb'
    const uri = await ConnectionURI.parse({connectionString: cs})

    assert.equal(uri.protocol, 'mongodb+srv')
    assert.equal(uri.username, '')
    assert.equal(uri.toString(), cs)
  })

  it('parses a mysql connection string', async () => {
    const cs = 'mysql://user:pwd@db.example.com:3306/prd_cms'
    const uri = await ConnectionURI.parse({connectionString: cs})

    assert.equal(uri.protocol, 'mysql')
    assert.equal(uri.host, 'db.example.com:3306')
    assert.equal(uri.authdb, 'prd_cms')
    assert.equal(uri.toString(), cs)
  })

  it('parses a redis connection string without db', async () => {
    const cs = 'redis://10.0.0.1:6379'
    const uri = await ConnectionURI.parse({connectionString: cs})

    assert.equal(uri.protocol, 'redis')
    assert.equal(uri.toString(), cs)
  })

  it('keeps the redis db index', async () => {
    const cs = 'redis://user:pwd@10.0.0.1:6379/2'
    const uri = await ConnectionURI.parse({connectionString: cs})
    assert.equal(uri.toString(), cs)
  })

  it('rejects an invalid scheme', async () => {
    await assert.rejects(
      ConnectionURI.parse({connectionString: 'mongo://127.0.0.1:27017/wtb'}),
      /Invalid connection string/
    )
  })

  it('merges secret credentials and authdb', async () => {
    const getSecret = mock.method(secretMgr, 'getSecret', async () => ({
      username: 'secretUser', password: 'secretPwd', authdb: 'admin'
    }))

    const uri = await ConnectionURI.parse({
      connectionString: 'mongodb://user:pwd@10.0.0.1:27017/wtb',
      secret: 'my-secret'
    })

    assert.equal(getSecret.mock.callCount(), 1)
    assert.deepEqual(getSecret.mock.calls[0].arguments, ['my-secret'])
    assert.equal(uri.toString(), 'mongodb://secretUser:secretPwd@10.0.0.1:27017/admin')
  })

  it('keeps the connection string db when the secret has no authdb', async () => {
    mock.method(secretMgr, 'getSecret', async () => ({username: 'u', password: 'p'}))

    const uri = await ConnectionURI.parse({
      connectionString: 'mysql://db.example.com:3306/prd_cms',
      secret: 'my-secret'
    })

    assert.equal(uri.toString(), 'mysql://u:p@db.example.com:3306/prd_cms')
  })

  it('ignores a non-JSON secret and keeps the connection string credentials', async () => {
    mock.method(secretMgr, 'getSecret', async () => 'plain-text-secret')

    const uri = await ConnectionURI.parse({
      connectionString: 'mysql://user:pwd@db.example.com:3306/prd_cms',
      secret: 'raw-secret'
    })

    assert.equal(uri.toString(), 'mysql://user:pwd@db.example.com:3306/prd_cms')
  })

  it('rejects when the secret lookup fails', async () => {
    mock.method(secretMgr, 'getSecret', async () => { throw new Error('AccessDenied') })

    await assert.rejects(
      ConnectionURI.parse({connectionString: 'mysql://db.example.com:3306/prd_cms', secret: 'invalidSecret'}),
      /error building connection URI: AccessDenied/
    )
  })
})
