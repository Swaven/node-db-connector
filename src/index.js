const VError = require('verror')
const ConnectionURI = require('./connectionUri.js')

class DbConnector {
  constructor(){
    this._options = null
    this._mongooseDbName = null
    this._mongoClients = null

    // list of mongo db names/aliases
    // for each  there is a top-level property with that name that references the DB object
    this._mongoDbNames = null
    this._mysqlDbNames = null
    this._redisDbNames = null
    this._logger = null
  }

  init(configs, options){
    this._options = options || {}
    this._connPromises = []
    this._mongoClients = []
    this._mongoDbNames = []
    this._mysqlDbNames = []
    this._redisDbNames = []
    this._logger = this._options.logger || console

    this._options.separator = this._options.separator || ':'

    // find mongoose connection
    var mongooseIdx = configs.findIndex((x) => {return x.mongoose})
    if (mongooseIdx >= 0){
      let mongooseConfig = configs.splice(mongooseIdx, 1)[0] // get mongoose config and remove it from array
      this._connPromises.push(this._connectMongoose(mongooseConfig))
    }

    // find & connect to mongo DBs
    var mongoConfigs = configs.filter((x) => {return x.connectionString.startsWith('mongodb')})
    if (mongoConfigs.length > 0){
      const mongodb = require('mongodb');
      for (let cfg of mongoConfigs){
        this._connPromises.push(this._connectMongo(mongodb, cfg))
      }
    }

    // find mysql configs
    var mysqlConfigs = configs.filter((x) => {return x.connectionString.startsWith('mysql://')})
    if (mysqlConfigs.length > 0){
      let mysql = require('promise-mysql')
      for (let cfg of mysqlConfigs){
        this._connPromises.push(this._connectMysql(cfg, mysql))
      }
    }

    // find redis configs
    var redisConfigs = configs.filter((x) => {return x.connectionString.startsWith('redis://')})
    if (redisConfigs.length > 0){
      let redis = require('redis')

      for (let cfg of redisConfigs){
        this._connPromises.push(this._connectRedis(cfg, redis))
      }
    }

    // wait for every connection to settle, so that close() can release the ones that did open
    return Promise.allSettled(this._connPromises).then((results) => {
      const failure = results.find(r => r.status === 'rejected')
      if (failure)
        throw failure.reason
    })
  }

  // close all connections
  close(){
    this._closePromises = [
      this._closeMongoose()
    ]
    this._closeMongos()
    this._closeMysql()
    this._closeRedis()
    return Promise.all(this._closePromises)
  }

  // connect using Mongoose
  async _connectMongoose(config){
    if (this._options.mongoose == null)
      throw new VError('Mongoose object must be provided')

    const uri = await ConnectionURI.parse(config)

    await new Promise((resolve, reject) => {
      const mongoose = this._options.mongoose
      mongoose.Promise = global.Promise // tells mongoose to use native Promise
      this._mongooseDbName = config.name

      // custom timeout when mongoose doesn't raise an error at all
      let tm = setTimeout(() => {
        reject(new VError(`Mongoose/${this._mongooseDbName} connection error`))
      }, 60 * 1000) // 1 minute

      const fail = (err) => {
        clearTimeout(tm)
        reject(new VError(err, `Mongoose/${this._mongooseDbName} connection error`))
      }

      const connecting = mongoose.connect(uri.toString(), typeof config.mongoose === 'object' ? config.mongoose : null)
      // mongoose >= 6 returns a promise that rejects on initial connection failure: left unhandled, it crashes the process
      if (typeof connecting?.catch === 'function')
        connecting.catch(fail)

      var mongoosedb = mongoose.connection
      mongoosedb.on('error', fail)

      mongoosedb.once('open', () => {
        clearTimeout(tm)
        this._logger.info(`Mongoose/${this._mongooseDbName} connection OK`)
        resolve()
      })
    })
  }

  // connecto to Mongo using native driver
  async _connectMongo(mongodb, config){
    const uri = await ConnectionURI.parse(config)

    if (!uri.authdb && !config.name)
      throw new VError('No DB name in connection string or config')

    // names of database to reference
    let dbNames
    if (!config.name)
      dbNames = [uri.authdb] // when no name is provided, use auth db
    else if (typeof config.name === 'string')
      dbNames = [config.name]
    else if (Array.isArray(config.name))
      dbNames = config.name
    else
      throw new VError('Name must be a string or an aray of string')

    const clientName = (config.name || uri.authdb).toString() // name of the mongo client for the connection
    const mongoclient = new mongodb.MongoClient(uri.toString())

    let client
    try{
      client = await mongoclient.connect()
    }
    catch(err){
      await mongoclient.close().catch(() => {})
      throw new VError(err, `Mongo/${clientName} connection error`)
    }

    if (this[clientName]){
      await client.close().catch(() => {})
      throw new VError('Cannot reference multiple clients with name %s', clientName)
    }

    // keep ref of reference connected client
    this._mongoClients.push({
      name: clientName, // for log/display purpose only
      client: client
    })

    // reference all dbs.
    // They all use the same client/socket connection.
    for (let name of dbNames){
      let alias
      [name, alias] = name.split(this._options.separator)
      alias = alias || name

      if (this[alias])
        throw new VError('Cannot have multiple connections to alias %s', alias)

      this[alias] = client.db(name)
      this._mongoDbNames.push(alias)
    }

    this._logger.info(`Mongo/${clientName} connection ok`)
  }

  async _connectMysql(config, mysql){
    const uri = await ConnectionURI.parse(config)
    const mySqlPool = mysql.createPool(uri.toString())
    if (!mySqlPool)
      throw new VError(`Invalid MySql/${config.name} connection string`)

    try{
      const cnx = await mySqlPool.getConnection()
      mySqlPool.releaseConnection(cnx)
    }
    catch(err){
      await mySqlPool.end().catch(() => {})
      throw new VError(err, `Mysql/${config.name} connection error`)
    }

    this[config.name] = mySqlPool
    this._mysqlDbNames.push(config.name)
    this._logger.info(`Mysql/${config.name} connection OK`)
  }

  // connect to Redis (driver v4+)
  async _connectRedis(config, redis){
    const uri = await ConnectionURI.parse(config)

    let connected = false
    const client = redis.createClient({
      url: uri.toString(),
      socket: {
        connectTimeout: 5000,
        // fail fast on the initial connection, reconnect with backoff once connected
        reconnectStrategy: (retries, cause) => connected
          ? Math.min(retries * 100, 3000)
          : (cause instanceof Error ? cause : new Error('Initial connection failed'))
      }
    })

    // must be registered before connect(): an unhandled 'error' event crashes the process
    client.on('error', err => {
      this._logger.error(`Redis/${config.name}: ${err.message}`)
    })

    try{
      await client.connect()
    }
    catch(err){
      if (client.isOpen)
        await Promise.resolve(client.destroy ? client.destroy() : client.disconnect()).catch(() => {})
      throw new VError(err, `Redis/${config.name} connection error`)
    }
    connected = true

    this[config.name] = client
    this._redisDbNames.push(config.name)
    this._logger.info(`Redis/${config.name} connection OK`)
  }

  // close mongoose connection
  _closeMongoose(){
    if (this._mongooseDbName == null)
      return Promise.resolve()

    const name = this._mongooseDbName
    this._mongooseDbName = null

    // mongoose >= 7 no longer accepts a callback: rely on the returned promise (available since mongoose 5)
    return Promise.resolve()
      .then(() => this._options.mongoose.disconnect())
      .then(
        () => this._logger.info(`Mongoose/${name} connection closed`),
        () => this._logger.info(`Mongoose/${name} connection close error`)
      )
  }

  //  close all native mongos connections
  _closeMongos(){
    if (this._mongoClients == null)
      return

    this._mongoDbNames?.forEach(alias => {
      delete this[alias]
    })
    this._mongoDbNames = null

    this._mongoClients?.forEach((client) => {
      this._closePromises.push(client.client.close().then(() => {
        this._logger.info(`Mongo/${client.name} connection closed`)
      })
      .catch(() => {
        this._logger.info(`Mongo/${client.name} connection close error`)
      }))
    })

    this._mongoClients = null
  }


  // closes all mysql connections
  _closeMysql(){
    this._mysqlDbNames?.forEach((dbName) => {
      this._closePromises.push(this[dbName].end().then(() => {
        this._logger.info(`Mysql/${dbName} connection closed`)
      })
      .catch(()=>{
        this._logger.info(`Mysql/${dbName} connection close error`)
      }))
    })
  }

  //  close all redis connections
  _closeRedis(){
    this._redisDbNames?.forEach((dbName)=>{
      const client = this[dbName]
      if (client == null)
        return
      this._closePromises.push(this._closeRedisClient(client).then(() => {
        this._logger.info(`Redis/${dbName} connection closed`)
      }).catch(() => {
        this._logger.info(`Redis/${dbName} connection close error`)
      }))
    })
  }

  // close() exists from redis v5, quit() is the v4 equivalent
  async _closeRedisClient(client){
    if (typeof client.close === 'function')
      return client.close()
    return client.quit()
  }
}

module.exports = exports = new DbConnector()
