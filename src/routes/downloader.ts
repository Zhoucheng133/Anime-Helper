import Database from "bun:sqlite";
// import auth from "./auth";
import { ResponseType, ToResponse } from "./types";
import xml2js  from "xml2js";
import axios from "axios";
import { Converter } from "opencc-js";
// import FormData from "form-data";

interface DownloaderListType{
  id: string,
  title: string,
  ass: string
}

interface DownloaderExcludeType{
  id: string,
  key: string,
}

export interface DownloaderConfigType{
  link: string,
  secret: string,
  // 使用aria时username无效
  username: string,
  freq: number,
  type: string,
  client: string,
}

interface DownloaderDataType{
  link: string,
  secret: string,
  username: string,
  client: string,
  freq: number,
  type: string,
  running: boolean,
  list: DownloaderListType[],
  exclude: DownloaderExcludeType[]
}

interface Log{
  ok: boolean,
  msg: string,
  time: number
}

interface SaveRunning{
  saverunning: number
}

async function qbitLogin(link: string, username: string, password: string): Promise<string[] | undefined> {
  const body = new URLSearchParams({ username, password });

  var res: any;

  try {
    res = await fetch(`${link}/api/v2/auth/login`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body,
    });
  } catch (_) {
    return [];
  }

  const status = await res.status;
  if (status < 200 || status >= 300) {
    return [];
  }

  const rawSetCookie = (res.headers as any).getSetCookie?.();
  if (rawSetCookie && rawSetCookie.length > 0) {
    return rawSetCookie;
  }
  const setCookie = res.headers.get('set-cookie');
  return setCookie ? [setCookie] : [];
}

async function qbitAddMagnetTask(link: string, cookie: string[], magnetLink: string): Promise<boolean> {
  const form = new FormData();
  form.append('urls', magnetLink);

  const res = await fetch(`${link}/api/v2/torrents/add`, {
    method: 'POST',
    headers: {
      'Cookie': cookie[0].split(';')[0],
    },
    body: form,
  });

  return res.status >= 200 && res.status < 300;
}


export async function downloadItem(client: string, host: string, username: string, secret: string, downloadLink: string): Promise<boolean>{
  if(client=="aria"){
    try {
      await axios.post(
        host,
        {
          "jsonrpc": "2.0",
          "method": "aria2.addUri",
          "id": 1,
          "params": [
            `token:${secret}`,
            [downloadLink],
            {}
          ],
        }
      );
    } catch (error) {
      return false;
    }
    return true;
  }else if(client=="qbit"){    
    const cookie=await qbitLogin(host, username, secret);
    if(!cookie || cookie.length==0){
      return false;
    }else{
      if(await qbitAddMagnetTask(host, cookie, downloadLink)){
        return true;
      }
    }
  }else if(client=="transmission"){

    const axiosConfig={
      auth: {
        username: username,
        password: secret
      },
      headers: {
        'X-Transmission-Session-Id': ''
      }
    }

    const postData = {
      method: "torrent-add",
      arguments: {
        filename: downloadLink 
      }
    };

    try {
      await axios.post(
        host,
        {
          "method": "torrent-add",
          "arguments": {
            "filename": downloadLink 
          }
        },
        {
          auth: {
            username: username,
            password: secret
          },
        }
      );
    } catch (error: any) {
      if (error.response && error.response.status === 409) {
        const sessionId = error.response.headers['x-transmission-session-id'];
        axiosConfig.headers['X-Transmission-Session-Id'] = sessionId;
        try {
          const retryRes = await axios.post(host, postData, axiosConfig);
          return retryRes.data;
        } catch (retryError) {
          return false;
        }
      }
      return false;
    }
  }
  return false
}

export class Downloader{
  private db: Database;

  constructor(db: Database) {
    this.db = db;
    try {
      const config = this.db.prepare(`SELECT running, saverunning FROM config WHERE id = '0'`).get() as { running: number, saverunning: number } | undefined;
      if (config && config.running === 1 && config.saverunning === 1) {
        this.run();
      }
    } catch (_) {}
  }

  interval: any;

  form: DownloaderDataType={
    link: "",
    secret: "",
    username: "",
    freq: 15,
    type: "mikan",
    running: false,
    list: [],
    exclude: [],
    client: "",
  }

  updateForm(): ResponseType{
    try {
      const sqlConfig = this.db.prepare(`SELECT * FROM downloader_config`).get() as DownloaderConfigType || null;
      if(sqlConfig!=null){
        this.form={
          ...this.form,
          ...sqlConfig,
          running: this.interval==undefined ? false : true,
          list: [],
          exclude: []
        }
      }

      const sqlList=this.db.prepare(`SELECT * FROM downloader_list`).all() as DownloaderListType[];
      const sqlExclude=this.db.prepare(`SELECT * FROM downloader_exclude`).all() as DownloaderExcludeType[];
      const saverunning=this.db.prepare(`SELECT saverunning FROM config WHERE id = '0'`).get() as SaveRunning;

      this.form={
        ...this.form,
        list: sqlList,
        exclude: sqlExclude,
      }
      return ToResponse(true, {
        ...this.form,
        ...saverunning,
      });
    } catch (error) {
      return ToResponse(false, error);
    }
  }

  log: Log[]=[];

  addLog(status: boolean, msg: string){
    if(this.log.length>=50){
      this.log.shift();
    }
    this.log.push({
      ok: status,
      msg: msg,
      time: Date.now()
    })
  }

  downloadHandler=async (list: any[])=>{
    for(let item of list){
      if(await downloadItem(this.form.client, this.form.link, this.form.username, this.form.secret, item.url)){
        this.addLog(true, `下载: ${item.title}`);
      }else{
        this.addLog(false, `下载: ${item.title} 失败`);
      }
    }
  }

  judge(){
    const t2s = Converter({ from: 'tw', to: 'cn' });
    const newItems=this.ls.filter(lsItem => !this.prels.some(prelsItem => lsItem.title == prelsItem.title));
    const exclusions=this.form.exclude;
    const bangumi=this.form.list;
    let filteredList=[];
    for(let item of newItems){
      let matchesBangumi = bangumi.some(b => 
        t2s(item.title).includes(b.title) && t2s(item.title).includes(b.ass)
      );
      let matchesExclusions = exclusions.some(e => 
        t2s(item.title).includes(e.key)
      );
      if (matchesBangumi && !matchesExclusions) {
        filteredList.push(item);
      }
    }    
    this.downloadHandler(filteredList);
  }

  prels: any[]=[];
  ls: any[]=[];

  async mainloop(){
    let url="";
    // 注意这里改成官方链接
    if(this.form.type=='mikan'){
      url='https://mikanime.tv/RSS/Classic';
    }else if(this.form.type=='kisssub'){
      url="https://kisssub.org/rss.xml";
    }
    try {
      const xml=(await axios.get(url)).data;
      const parser = new xml2js.Parser();
      parser.parseString(xml, (err, result) => {
        if (err) {
          this.addLog(false, "解析rss失败");
          return;
        }
        var list=[];
        var items=result.rss.channel[0].item;
        for(let item of items){
          list.push({
            'title': item['title'][0].trim(),
            'url': item['enclosure'][0]['$']["url"],
          })
        }
        // if(getPrels().length==0){
        if(this.prels.length==0){
          // setPrels(list);
          this.prels=list;
          // setLs(list);
          this.ls=list;
          this.addLog(true, "请求rss成功");
          return;
        }else{
          // setPrels(getLs());
          this.prels=this.ls;
          // setLs(list);
          this.ls=list;
          this.addLog(true, "请求rss成功");
          this.judge();
        }
      });
    } catch (error) {
      this.addLog(false, "解析rss失败");
    }
  }

  async getLog(){
    return ToResponse(true, this.log);
  }

  async run(): Promise<ResponseType>{
    if(this.interval!=undefined){
      return ToResponse(false, "在运行中");
    }
    this.updateForm();
    this.addLog(true, "开始运行");
    this.mainloop()
      let intervalTime=this.form.freq*1000*60;
      // 注意下面这行为测试代码
      // let intervalTime=this.form.freq*1000;
      this.interval=setInterval(()=>{
        this.mainloop()
      }, intervalTime);

    try {
      this.db.prepare(`UPDATE config SET running = 1 WHERE id = '0'`).run();
    } catch (_) {}

    return ToResponse(true, "");
  }

  async stop(): Promise<ResponseType>{
    if(this.interval==undefined){
      return ToResponse(false, "不在运行中");
    }
    clearInterval(this.interval);
    this.interval=undefined;
    this.addLog(true, "停止运行");

    try {
      this.db.prepare(`UPDATE config SET running = 0 WHERE id = '0'`).run();
    } catch (_) {}

    return ToResponse(true, "");
  }

  async get(): Promise<ResponseType> { 
    return this.updateForm()
  }

  validListItem(data: any): boolean{
    return (
      data &&
      typeof data.id === "string" &&
      typeof data.title === "string" &&
      typeof data.ass === "string"
    );
  }

  validExcludeItem(data: any): boolean{
    return (
      data &&
      typeof data.id === "string" &&
      typeof data.key === "string"
    );
  }

  // 添加到下载列表
  async addToList(body: any): Promise<ResponseType>{
    if (!body || !body.data || !this.validListItem(body.data)) {
      return ToResponse(false, "参数不正确");
    }

    try {
      const data=body.data as DownloaderListType;
      this.db.prepare(`INSERT INTO downloader_list VALUES (?, ?, ?)`).run(data.id, data.title, data.ass);
    } catch (error) {
      return ToResponse(false, error);
    }
    this.updateForm();
    return ToResponse(true, "");

  }

  // 从下载列表中删除
  async delFromList(id: string): Promise<ResponseType>{
    try {
      this.db.prepare(`DELETE FROM downloader_list WHERE id = ?`).run(id);
    } catch (error) {
      return ToResponse(false, error);
    }
    this.updateForm();
    return ToResponse(true, "");
  }

  // 添加排除项目
  async addToExclude(body: any): Promise<ResponseType>{
    if (!body || !body.data || !this.validExcludeItem(body.data)) {
      return ToResponse(false, "参数不正确");
    }

    try {
      const data=body.data as DownloaderExcludeType;
      this.db.prepare(`INSERT INTO downloader_exclude VALUES (?, ?)`).run(data.id, data.key);
    } catch (error) {
      return ToResponse(false, error);
    }
    this.updateForm();
    return ToResponse(true, "");
  }

  // 删除排除项目
  async delFromExclude(id: string): Promise<ResponseType>{
    try {
      this.db.prepare(`DELETE FROM downloader_exclude WHERE id = ?`).run(id);
    } catch (error) {
      return ToResponse(false, error);
    }
    this.updateForm();
    return ToResponse(true, "");
  }

  validConfigItem(data: any): boolean{
    return (
      data &&
      typeof data.link === "string" &&
      typeof data.secret === "string" &&
      typeof data.freq === "number" &&
      typeof data.type === "string" &&
      typeof data.client == "string" &&
      (data.type=='mikan' || data.type=='kisssub') &&
      (data.client=='aria' || data.client=='qbit' || data.client=='transmission')
    );
  }

  // 检查下载器配置
  async check(body: any): Promise<ResponseType>{
    if (!body || !body.data || !this.validConfigItem(body.data)) {
      return ToResponse(false, "参数不正确");
    }

    switch (body.data.client) {
      case "aria":
        try {
          const response=await axios.post(
            `${body.data.link}`,
            {
              "jsonrpc": "2.0",
              "method":"aria2.getVersion",
              "id": 1,
              "params":[`token:${body.data.secret}`,]
            }
          )
          return ToResponse(true, response.data['result']['version']);
        } catch (_) {
          return ToResponse(false, "");
        }

      case "qbit":
        const session=await qbitLogin(body.data.link, body.data.username, body.data.secret)
        return ToResponse(session!=null && session.length!=0, "");

      case "transmission":
        const axiosConfig={
          auth: {
            username: body.data.username,
            password: body.data.secret
          },
          headers: {
            'X-Transmission-Session-Id': ''
          }
        }
        try {
          await axios.post(
            `${body.data.link}`,
            {
              method: "session-get",
            },
            axiosConfig
          )
        } catch (error: any) {
          if (error.response && error.response.status === 409) {
            const sessionId = error.response.headers['x-transmission-session-id'];
            axiosConfig.headers['X-Transmission-Session-Id'] = sessionId;
            try {
              const retryRes = await axios.post(
                `${body.data.link}`,
                {
                  method: "session-get",
                },
                axiosConfig
              );
              return ToResponse(retryRes.data.result=='success', "");;
            } catch (retryError) {
              return ToResponse(false, "");;
            }
          }
          return ToResponse(false, "");
        }
    
      default:
        return ToResponse(false, "客户端类型不合法");
    }
    
  }

  // 保存表单
  async save(body: any): Promise<ResponseType>{
    if (!body || !body.data || !this.validConfigItem(body.data)) {
      return ToResponse(false, "参数不正确");
    }
    
    try {
      const data=body.data as DownloaderConfigType;
      const { saverunning } = body.data;
      this.db.transaction(() => {
        this.db.prepare(`INSERT OR REPLACE INTO downloader_config (id, link, secret, freq, type, client, username) VALUES (?, ?, ?, ?, ?, ?, ?)`)
          .run("0", data.link, data.secret, data.freq, data.type, data.client, data.username??"");
        if (typeof saverunning === "boolean") {
          this.db.prepare("UPDATE config SET saverunning = ? WHERE id = '0'").run(saverunning ? 1 : 0);
        }
      })();
    } catch (error) {
      return ToResponse(false, error);
    }
    this.updateForm();
    return ToResponse(true, "");
  }

  // 保存运行状态
  async saveRunning(body: any){
    if (!body || body.save==undefined || typeof body.save!="boolean") {
      return ToResponse(false, "参数不正确");
    }
    try {
      this.db.prepare(`UPDATE config SET saverunning = ? WHERE id = '0'`)
      .run(body.save==true ? 1 : 0);
    } catch (error) {
      return ToResponse(false, error);
    }
    return ToResponse(true, "");
  }
}