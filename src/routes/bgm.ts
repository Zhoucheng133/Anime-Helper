import axios from "axios";
import Database from "bun:sqlite";
import { ResponseType, ToResponse } from "./types";
import dayjs from "dayjs";
import { coverUrl, getBgmConfig, getBgmUrls, parseMirror } from "../config/url";

interface CalendarItem{
  id: number,
  title: string,
  added: boolean,
  image: string,
}

interface BgmSearchItem{
  title: string,
  id: string,
  eps: number,
  image: string,
}

interface InfoboxEntry {
  key: string;
  value: string | { v: string }[];
}

function subjectDetails(subject: { infobox?: InfoboxEntry[]; tags?: { name: string }[] }) {
  const fields = new Map((subject.infobox ?? []).map(({ key, value }) => [
    key, Array.isArray(value) ? value.map(entry => entry.v).filter(Boolean).join('、') : value
  ]));
  return {
    director: fields.get('导演'),
    studio: fields.get('动画制作'),
    originalWork: fields.get('原作'),
    music: fields.get('音乐'),
    broadcastDay: fields.get('放送星期'),
    endDate: fields.get('播放结束') || fields.get('放送结束'),
    tags: (subject.tags ?? []).slice(0, 6).map(tag => tag.name),
  };
}

const headers = { 'User-Agent': 'Zhoucheng133/Anime-Helper (https://github.com/Zhoucheng133/Anime-Helper)' };

export class Bgm{
  private db: Database;

  constructor(db: Database) {
    this.db = db;
  }

  getConfig(): ResponseType {
    return ToResponse(true, {
      ...getBgmConfig(this.db),
      env: {
        bgmAPI: process.env.bgmAPI || "",
        bgmLain: process.env.bgmLain || "",
      },
    });
  }

  saveConfig(body: unknown): ResponseType {
    if (!body || typeof body !== "object" || !("bgmAPI" in body) || !("bgmLain" in body)) {
      return ToResponse(false, "请同时提交 API 和图片镜像设置");
    }
    const disableMirrors = "disableMirrors" in body ? body.disableMirrors : getBgmConfig(this.db).disableMirrors;
    if (typeof disableMirrors !== "boolean") {
      return ToResponse(false, "镜像开关设置无效");
    }
    const bgmAPI = parseMirror(body.bgmAPI);
    const bgmLain = parseMirror(body.bgmLain);
    if (bgmAPI === undefined || bgmLain === undefined) {
      const label = bgmAPI === undefined ? "API" : "图片";
      return ToResponse(false, `${label} 镜像地址无效，请填写 HTTP(S) 地址，不含账号、密码、查询参数或片段`);
    }
    try {
      this.db.query("INSERT OR REPLACE INTO bgm_config (id, bgmAPI, bgmLain, disableMirrors) VALUES (0, ?, ?, ?)")
        .run(bgmAPI, bgmLain, disableMirrors ? 1 : 0);
      return ToResponse(true, "");
    } catch {
      return ToResponse(false, "保存 Bangumi 镜像设置失败");
    }
  }

  isDatePassed(dateString: string): boolean {
    const inputDate = new Date(dateString);
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    return inputDate <= today;
  }

  async calendar(): Promise<ResponseType>{
    let ls: CalendarItem[][] = [];
    
    try {
      const { bgmAPI, bgmLain } = getBgmUrls(this.db);
      const response = (await axios.get(`${bgmAPI}/calendar`, {
        timeout: 10000,
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/91.0.4472.124 Safari/537.36',
          'Content-Type': "application/json",
        }
      })).data;
      const allTitles = response.flatMap((day: any) => day.items.map((item: any) =>
        item.name_cn.length === 0 ? item.name : item.name_cn
      ));
      const placeholders = allTitles.map(() => "?").join(", ");
      const existingTitlesSet = new Set(this.db.prepare(
        `SELECT title FROM list WHERE title IN (${placeholders})`
      ).all(...allTitles).map((row: any) => row.title));
      ls = response.map((day: any) => day.items.map((item: any) => ({
        id: item.id,
        title: item.name_cn.length === 0 ? item.name : item.name_cn,
        added: existingTitlesSet.has(item.name_cn.length === 0 ? item.name : item.name_cn),
        image: coverUrl(item.images?.common, bgmLain)
      })));
      const lastDay = ls.pop();
      if (lastDay) {
        ls.unshift(lastDay);
      }
    } catch {
      return ToResponse(false, "无法获取每日放送，请检查网络或 BGM 镜像设置");
    }

    return ToResponse(true, ls);
  }

  async search(keyword: any): Promise<ResponseType>{

    if(!keyword){
      return ToResponse(false, "缺少参数");
    }

    let list: BgmSearchItem[]=[];

    try {
      const { bgmAPI, bgmLain } = getBgmUrls(this.db);
      const {data: result}=await axios.post(`${bgmAPI}/v0/search/subjects`, {
        keyword: keyword,
        filter: {
          type: [2],
        },
      }, {
        timeout: 10000,
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/91.0.4472.124 Safari/537.36'
        }
      });

      list=result.data.map((item: any)=>{
        return <BgmSearchItem>{
          title: item['name_cn'].length==0 ? item['name'] : item['name_cn'],
          id: item['id'].toString(),
          eps: item['eps'],
          image: coverUrl(item.images?.common, bgmLain)
        }
      })
    } catch {
      return ToResponse(false, "无法搜索 Bangumi 条目，请检查网络或 BGM 镜像设置");
    }

    return ToResponse(true, list);
  }

  private async getEps(id: string, bgmAPI: string) {
    let updates = 0;
    let weekday: number | undefined;
    let eps = 0;
    let offset = 0;
    do {
      const { data } = await axios.get(`${bgmAPI}/v0/episodes`, {
        headers,
        params: { subject_id: id, type: 0, ...(offset ? { offset } : {}) },
        timeout: 8000,
      });
      eps = data.total;
      if (!data.data.length) break;
      for (const episode of data.data) {
        if (episode.type !== 0 || !episode.airdate) continue;
        if (weekday == null && dayjs(episode.airdate).isValid()) weekday = dayjs(episode.airdate).day();
        if (this.isDatePassed(episode.airdate)) updates++;
      }
      offset += data.data.length;
    } while (offset < eps);
    return { weekday, updates, eps };
  }

  async info(id: string): Promise<ResponseType> {
    if (!/^\d+$/.test(id)) return ToResponse(false, '无效的条目 ID');
    try {
      const { bgmAPI, bgmLain } = getBgmUrls(this.db);
      const [{ data: subject }, episodes] = await Promise.all([
        axios.get(`${bgmAPI}/v0/subjects/${id}`, { headers, timeout: 10000 }),
        this.getEps(id, bgmAPI).catch(() => undefined),
      ]);
      return ToResponse(true, {
        id: String(subject.id),
        title: subject.name_cn || subject.name,
        originalTitle: subject.name,
        summary: subject.summary?.trim(),
        platform: subject.platform,
        date: subject.date,
        image: coverUrl(subject.images?.common, bgmLain),
        score: subject.rating?.score ?? 0,
        rank: subject.rating?.rank,
        votes: subject.rating?.total,
        eps: episodes?.eps || subject.eps || 0,
        updates: episodes?.updates ?? null,
        weekday: episodes?.weekday,
        ...subjectDetails(subject),
      });
    } catch {
      return ToResponse(false, '无法获取 Bangumi 条目，请稍后重试');
    }
  }
}
