// Run once, locally. The server reads the verifier only at startup.
import {randomBytes,scryptSync} from 'node:crypto';
import {mkdirSync,writeFileSync} from 'node:fs';
import {dirname,join} from 'node:path';
const file=process.env.RESET_FILE||join(process.env.DATA||'data','reset.json');
const generate=!Object.hasOwn(process.env,'CUP_ADMIN_PASSWORD');
if(generate&&!process.stdout.isTTY){
  throw Error('请在本机终端交互运行，或通过 CUP_ADMIN_PASSWORD 提供管理密码。');
}
const password=generate?randomBytes(15).toString('base64url'):process.env.CUP_ADMIN_PASSWORD;
if(password.length<12||password.length>128)throw Error('管理密码长度应在 12 到 128 个字符之间。');
const salt=randomBytes(16).toString('hex');
const hash=scryptSync(password,salt,32).toString('hex');
mkdirSync(dirname(file),{recursive:true,mode:0o700});
try{
  writeFileSync(file,JSON.stringify({salt,hash}),{flag:'wx',mode:0o600});
}catch(e){
  if(e.code==='EEXIST')throw Error('已存在管理密码校验文件，本次未覆盖。');
  throw e;
}
console.log('已创建管理密码校验文件。请启动或重启服务。');
if(generate)console.log('请私下保存本次生成的密码，仅显示一次。\n'+password);
