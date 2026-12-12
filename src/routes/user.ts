import Database from "bun:sqlite";
import { ResponseType, ToResponse } from "./types";
import { nanoid } from "nanoid";
import bcrypt from 'bcrypt';
import jwt from 'jsonwebtoken';
import { getRefreshSecret, getAccessSecret, updateSecrets } from "../config";
import { IpBlocker } from "../config/ipBlock";

export class User{
  private db: Database;
  private ipBlocker: IpBlocker;

  constructor(db: Database, ipBlocker?: IpBlocker) {
    this.db = db;
    this.ipBlocker = ipBlocker ?? new IpBlocker(db);
  }

  // 检查是否需要注册(true/false)
  checkInit(): ResponseType {
    const rowCount = this.db
      .prepare("SELECT COUNT(*) AS count FROM user")
      .get() as { count: number };
    return ToResponse(true, rowCount.count === 0);
  }

  // 注册
  register(body: any): ResponseType{
    const rowCount = this.db
      .prepare("SELECT COUNT(*) AS count FROM user")
      .get() as { count: number };
    if(rowCount.count != 0){
      return ToResponse(false, "用户已存在")
    }
    
    if (!body || !body.username || !body.password) {
      return ToResponse(false, "参数不正确");
    }
    const { username, password } = body;
    try {
      const existingUser = this.db.prepare("SELECT * FROM user WHERE username = ?").get(username);
      if (existingUser) {
        return ToResponse(false, "用户名已存在");
      }
      const id=nanoid();
      this.db.prepare("INSERT INTO user (id, username, password) VALUES (?, ?, ?)")
        .run(id, username, bcrypt.hashSync(password, 10));
      return ToResponse(true, "");
    } catch (error) {
      return ToResponse(false, error)
    }
  }

  // 登录
  async login(body: any, cookie: any, ip: string = ""): Promise<ResponseType>{
    const blockState = this.ipBlocker.check(ip);
    if (blockState.blocked) {
      const minutes = Math.max(1, Math.ceil(blockState.retryAfterMs / 60000));
      return ToResponse(false, `登录失败次数过多，请在 ${minutes} 分钟后再试`);
    }

    if (!body || !body.username || !body.password) {
      return ToResponse(false, "参数不正确");
    }

    const { username, password } = body;

    const user = this.db.prepare("SELECT password FROM user WHERE username = ?").get(username) as any;
    if (!user) {
      this.ipBlocker.recordFailure(ip);
      return ToResponse(false, "用户名或密码不正确");
    }
    const match = bcrypt.compareSync(password, user.password);
    if (!match) {
      this.ipBlocker.recordFailure(ip);
      return ToResponse(false, "用户名或密码不正确");
    }

    this.ipBlocker.recordSuccess(ip);

    const accessToken=jwt.sign(
      {
        username,
      }, 
      getAccessSecret(),
      {
        expiresIn: "10m",
      }
    );

    const refreshToken = jwt.sign(
      {
        username,
      }, 
      getRefreshSecret(),
      {
        expiresIn: "30d",
      }
    );

    cookie.animehelper_refresh_token.set({
      value: refreshToken,
      maxAge: 30 * 24 * 60 * 60,
      httpOnly: true,
      path: "/api/refresh",
    })

    return ToResponse(true, accessToken);
  }

  // 修改密码
  async changePassword(body: any, headers: any): Promise<ResponseType>{
    if(!body || !body.password || !body.newPassword){
      return ToResponse(false, "参数不正确");
    }

    const { password, newPassword } = body;
    try {
      const decoded = jwt.verify(headers.token, getAccessSecret()) as any;
      const username = decoded.username;
      const user = this.db.prepare("SELECT password FROM user WHERE username = ?").get(username) as any;
      if (!user || !bcrypt.compareSync(password, user.password)) {
        return ToResponse(false, "旧密码不正确");
      }
      this.db.prepare("UPDATE user SET password = ? WHERE username = ?")
        .run(bcrypt.hashSync(newPassword, 10), username);
      return ToResponse(true, "修改成功，请重新登录");
    } catch (error) {
      return ToResponse(false, "身份验证失败或已过期");
    }
  }

  // 注销
  logout(cookie: any){
    cookie.animehelper_refresh_token.set({
      value: "",
      maxAge: 0,
      httpOnly: true,
      path: "/api/refresh",
    })
    return ToResponse(true, "");
  }
}