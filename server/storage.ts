import { 
  users, qrCodes, scans, activationKeys,
  type User, type InsertUser, 
  type QrCode, type InsertQrCode,
  type Scan, type InsertScan,
  type ActivationKey, type InsertActivationKey
} from "@shared/schema";
import { db } from "./db";
import { eq, desc, and, sql, gte, lte } from "drizzle-orm";
import { randomUUID } from "crypto";

export interface IStorage {
  // User operations
  getUser(id: string): Promise<User | undefined>;
  getUserByEmail(email: string): Promise<User | undefined>;
  createUser(user: InsertUser): Promise<User>;
  updateUser(id: string, updates: Partial<User>): Promise<User | undefined>;
  
  // QR Code operations
  getQrCode(id: string): Promise<QrCode | undefined>;
  getQrCodeByShortCode(shortCode: string): Promise<QrCode | undefined>;
  getUserQrCodes(userId: string): Promise<QrCode[]>;
  createQrCode(qrCode: InsertQrCode & { userId: string }): Promise<QrCode>;
  updateQrCode(id: string, updates: Partial<QrCode>): Promise<QrCode | undefined>;
  deleteQrCode(id: string): Promise<boolean>;
  
  // Scan operations
  createScan(scan: InsertScan): Promise<Scan>;
  getQrCodeScans(qrCodeId: string): Promise<Scan[]>;
  getUserScanStats(userId: string): Promise<any>;
  getScanAnalytics(qrCodeId: string, startDate?: Date, endDate?: Date): Promise<any>;
  
  // Activation key operations
  getActivationKey(keyCode: string): Promise<ActivationKey | undefined>;
  createActivationKey(key: InsertActivationKey): Promise<ActivationKey>;
  useActivationKey(keyCode: string, userId: string): Promise<boolean>;
  getUnusedActivationKeys(): Promise<ActivationKey[]>;
  
  // Admin operations
  getAllUsers(): Promise<User[]>;
  getSystemStats(): Promise<any>;
}

export class DatabaseStorage implements IStorage {
  async getUser(id: string): Promise<User | undefined> {
    const [user] = await db.select().from(users).where(eq(users.id, id));
    return user || undefined;
  }

  async getUserByEmail(email: string): Promise<User | undefined> {
    const [user] = await db.select().from(users).where(eq(users.email, email));
    return user || undefined;
  }

  async createUser(insertUser: InsertUser): Promise<User> {
    const [user] = await db.insert(users).values(insertUser).returning();
    return user;
  }

  async updateUser(id: string, updates: Partial<User>): Promise<User | undefined> {
    const [user] = await db
      .update(users)
      .set({ ...updates, updatedAt: new Date() } as any)
      .where(eq(users.id, id))
      .returning();
    return user || undefined;
  }

  async getQrCode(id: string): Promise<QrCode | undefined> {
    const [qrCode] = await db.select().from(qrCodes).where(eq(qrCodes.id, id));
    return qrCode || undefined;
  }

  async getQrCodeByShortCode(shortCode: string): Promise<QrCode | undefined> {
    const [qrCode] = await db.select().from(qrCodes).where(eq(qrCodes.shortCode, shortCode));
    return qrCode || undefined;
  }

  async getUserQrCodes(userId: string): Promise<QrCode[]> {
    return await db
      .select()
      .from(qrCodes)
      .where(eq(qrCodes.userId, userId))
      .orderBy(desc(qrCodes.createdAt));
  }

  async createQrCode(qrCodeData: InsertQrCode & { userId: string }): Promise<QrCode> {
    const shortCode = randomUUID().slice(0, 8);
    
    // Ensure defaults for new styling fields
    const qrData = {
      ...qrCodeData,
      shortCode,
      foregroundColor: qrCodeData.foregroundColor || "#000000",
      backgroundColor: qrCodeData.backgroundColor || "#FFFFFF",
      cornerSquareStyle: qrCodeData.cornerSquareStyle || "square",
      cornerDotStyle: qrCodeData.cornerDotStyle || "square",
    };
    
    const [qrCode] = await db
      .insert(qrCodes)
      .values(qrData)
      .returning();
    
    // Update user's used quota
    await db
      .update(users)
      .set({ usedQuota: sql`${users.usedQuota} + 1` })
      .where(eq(users.id, qrCodeData.userId));
    
    return qrCode;
  }

  async updateQrCode(id: string, updates: Partial<QrCode>): Promise<QrCode | undefined> {
    const [qrCode] = await db
      .update(qrCodes)
      .set({ ...updates, updatedAt: new Date() })
      .where(eq(qrCodes.id, id))
      .returning();
    return qrCode || undefined;
  }

  async deleteQrCode(id: string): Promise<boolean> {
    const result = await db.delete(qrCodes).where(eq(qrCodes.id, id));
    return (result.rowCount || 0) > 0;
  }

  async createScan(scan: InsertScan): Promise<Scan> {
    const [newScan] = await db.insert(scans).values(scan).returning();
    
    // Increment scan count
    await db
      .update(qrCodes)
      .set({ scanCount: sql`${qrCodes.scanCount} + 1` })
      .where(eq(qrCodes.id, scan.qrCodeId));
    
    return newScan;
  }

  async getQrCodeScans(qrCodeId: string): Promise<Scan[]> {
    return await db
      .select()
      .from(scans)
      .where(eq(scans.qrCodeId, qrCodeId))
      .orderBy(desc(scans.scannedAt));
  }

  async getUserScanStats(userId: string): Promise<any> {
    const result = await db
      .select({
        totalScans: sql<number>`sum(${qrCodes.scanCount})`.mapWith(Number),
        totalQrCodes: sql<number>`count(*)`.mapWith(Number),
      })
      .from(qrCodes)
      .where(eq(qrCodes.userId, userId));

    return result[0] || { totalScans: 0, totalQrCodes: 0 };
  }

  async getScanAnalytics(qrCodeId: string, startDate?: Date, endDate?: Date): Promise<any> {
    let whereClause = eq(scans.qrCodeId, qrCodeId);
    
    if (startDate && endDate) {
      whereClause = and(
        eq(scans.qrCodeId, qrCodeId),
        gte(scans.scannedAt, startDate),
        lte(scans.scannedAt, endDate)
      )!;
    }
    
    const scanData = await db.select().from(scans).where(whereClause);
    
    // Group by country for geographic distribution
    const countryStats = scanData.reduce((acc: any, scan) => {
      const country = scan.country || 'Unknown';
      acc[country] = (acc[country] || 0) + 1;
      return acc;
    }, {});

    return {
      totalScans: scanData.length,
      countryDistribution: countryStats,
      deviceBreakdown: scanData.reduce((acc: any, scan) => {
        const device = scan.device || 'Unknown';
        acc[device] = (acc[device] || 0) + 1;
        return acc;
      }, {}),
      scansByDate: scanData.reduce((acc: any, scan) => {
        const date = scan.scannedAt.toISOString().split('T')[0];
        acc[date] = (acc[date] || 0) + 1;
        return acc;
      }, {}),
    };
  }

  async getActivationKey(keyCode: string): Promise<ActivationKey | undefined> {
    const [key] = await db
      .select()
      .from(activationKeys)
      .where(eq(activationKeys.keyCode, keyCode));
    return key || undefined;
  }

  async createActivationKey(keyData: InsertActivationKey): Promise<ActivationKey> {
    const keyCode = `QR-${randomUUID().slice(0, 6).toUpperCase()}-${randomUUID().slice(0, 6).toUpperCase()}`;
    const [key] = await db
      .insert(activationKeys)
      .values({ ...keyData, keyCode })
      .returning();
    return key;
  }

  async useActivationKey(keyCode: string, userId: string): Promise<boolean> {
    const key = await this.getActivationKey(keyCode);
    if (!key || key.isUsed || (key.expiresAt && key.expiresAt < new Date())) {
      return false;
    }

    // Update activation key as used
    await db
      .update(activationKeys)
      .set({ 
        isUsed: true, 
        usedBy: userId, 
        usedAt: new Date() 
      })
      .where(eq(activationKeys.keyCode, keyCode));

    // Update user's quota
    await db
      .update(users)
      .set({ qrCodeQuota: sql`${users.qrCodeQuota} + ${key.qrCodeQuantity}` })
      .where(eq(users.id, userId));

    return true;
  }

  async getUnusedActivationKeys(): Promise<ActivationKey[]> {
    return await db
      .select()
      .from(activationKeys)
      .where(eq(activationKeys.isUsed, false))
      .orderBy(desc(activationKeys.createdAt));
  }

  async getAllUsers(): Promise<User[]> {
    return await db
      .select()
      .from(users)
      .orderBy(desc(users.createdAt));
  }

  async getSystemStats(): Promise<any> {
    const userCount = await db.select({ count: sql<number>`count(*)`.mapWith(Number) }).from(users);
    const qrCodeCount = await db.select({ count: sql<number>`count(*)`.mapWith(Number) }).from(qrCodes);
    const scanCount = await db.select({ count: sql<number>`count(*)`.mapWith(Number) }).from(scans);
    const activeKeyCount = await db
      .select({ count: sql<number>`count(*)`.mapWith(Number) })
      .from(activationKeys)
      .where(eq(activationKeys.isUsed, false));

    return {
      totalUsers: userCount[0]?.count || 0,
      totalQrCodes: qrCodeCount[0]?.count || 0,
      totalScans: scanCount[0]?.count || 0,
      activeKeys: activeKeyCount[0]?.count || 0,
    };
  }
}

export const storage = new DatabaseStorage();
