import {spawn} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import assert from 'node:assert/strict';

const base='https://host.example.test';
const port=5297;
const server=spawn(process.execPath,['server/start.mjs','--hosted','--no-open'],{
  env:{...process.env,PORT:String(port),HOST:'127.0.0.1',PUBLIC_ORIGIN:base,SIRIUS_PASSWORD:randomUUID(),UPSTOX_ACCESS_TOKEN:''},
  stdio:['ignore','pipe','ignore']
});
try {
  await new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>reject(Error('Hosted server startup timed out.')),15000);
    server.once('exit',()=>{clearTimeout(timer);reject(Error('Hosted startup failed.'));});
    server.stdout.once('data',()=>{clearTimeout(timer);resolve();});
  });
  const {request}=await import('node:http');
  const probe=(path,headers={},method='GET')=>new Promise((resolve,reject)=>{
    const req=request({hostname:'127.0.0.1',port,path,method,headers:{Host:new URL(base).host,...headers}},res=>{
      res.resume();
      res.on('end',()=>resolve(res.statusCode));
    });
    req.on('error',reject);
    req.end();
  });
  assert.equal(await probe('/healthz'),200);
  assert.equal(await probe('/api/ticks'),401);
  assert.equal(await probe('/api/candles'),401);
  assert.equal(await probe('/api/breadth'),401);
  assert.equal(await probe('/api/status',{Host:'other.example.test'}),403);
  assert.equal(await probe('/api/session',{Origin:'https://other.example.test'},'POST'),403);
  assert.equal(await probe('/api/session',{Origin:base},'POST'),403);
  console.log('Hosted binding, health, same-origin guard and unauthorized broker endpoints passed.');
} finally {server.kill();}
