import type { Express } from "express";
import { createServer, type Server } from "http";
import { storage } from "./storage";
import bcrypt from "bcrypt";
import jwt from "jsonwebtoken";
import { z } from "zod";
import { insertUserSchema, insertQrCodeSchema, insertScanSchema } from "@shared/schema";

const JWT_SECRET = process.env.JWT_SECRET || "your-secret-key";

// Middleware to verify JWT token
const authenticateToken = async (req: any, res: any, next: any) => {
  const authHeader = req.headers['authorization'];
  const token = authHeader && authHeader.split(' ')[1];

  if (!token) {
    return res.status(401).json({ message: 'Access token required' });
  }

  try {
    const decoded = jwt.verify(token, JWT_SECRET) as any;
    const user = await storage.getUser(decoded.userId);
    if (!user) {
      return res.status(401).json({ message: 'Invalid token' });
    }
    req.user = user;
    next();
  } catch (error) {
    return res.status(403).json({ message: 'Invalid token' });
  }
};

// Admin middleware
const requireAdmin = (req: any, res: any, next: any) => {
  if (req.user.role !== 'admin') {
    return res.status(403).json({ message: 'Admin access required' });
  }
  next();
};

export async function registerRoutes(app: Express): Promise<Server> {
  // Auth routes
  app.post("/api/auth/register", async (req, res) => {
    try {
      const userData = insertUserSchema.parse(req.body);
      
      // Check if user already exists
      const existingUser = await storage.getUserByEmail(userData.email);
      if (existingUser) {
        return res.status(400).json({ message: "User already exists" });
      }

      // Hash password
      const hashedPassword = await bcrypt.hash(userData.password, 10);
      
      const user = await storage.createUser({
        ...userData,
        password: hashedPassword,
      });

      const token = jwt.sign({ userId: user.id }, JWT_SECRET);
      
      res.json({
        user: { ...user, password: undefined },
        token,
      });
    } catch (error) {
      console.error('Registration error:', error);
      if (error instanceof Error && error.message.includes('Validation error')) {
        res.status(400).json({ message: "Please check your input and try again. Make sure all fields are filled correctly." });
      } else {
        res.status(400).json({ message: "Invalid input. Please check all fields and try again." });
      }
    }
  });

  app.post("/api/auth/login", async (req, res) => {
    try {
      const { email, password } = req.body;
      
      const user = await storage.getUserByEmail(email);
      if (!user) {
        return res.status(401).json({ message: "Invalid credentials" });
      }

      const isValidPassword = await bcrypt.compare(password, user.password);
      if (!isValidPassword) {
        return res.status(401).json({ message: "Invalid credentials" });
      }

      const token = jwt.sign({ userId: user.id }, JWT_SECRET);
      
      res.json({
        user: { ...user, password: undefined },
        token,
      });
    } catch (error) {
      res.status(500).json({ message: "Server error", error });
    }
  });

  app.get("/api/auth/me", authenticateToken, async (req: any, res) => {
    res.json({ user: { ...req.user, password: undefined } });
  });

  // QR Code routes
  app.get("/api/qr-codes", authenticateToken, async (req: any, res) => {
    try {
      const qrCodes = await storage.getUserQrCodes(req.user.id);
      res.json(qrCodes);
    } catch (error) {
      res.status(500).json({ message: "Server error", error });
    }
  });

  app.post("/api/qr-codes", authenticateToken, async (req: any, res) => {
    try {
      // Check quota
      if (req.user.usedQuota >= req.user.qrCodeQuota) {
        return res.status(400).json({ message: "QR code quota exceeded" });
      }

      const qrCodeData = insertQrCodeSchema.parse(req.body);
      const qrCode = await storage.createQrCode({
        ...qrCodeData,
        userId: req.user.id,
      });

      res.json(qrCode);
    } catch (error) {
      res.status(400).json({ message: "Invalid input", error });
    }
  });

  app.put("/api/qr-codes/:id", authenticateToken, async (req: any, res) => {
    try {
      const { id } = req.params;
      const updates = req.body;

      // Verify ownership
      const qrCode = await storage.getQrCode(id);
      if (!qrCode || qrCode.userId !== req.user.id) {
        return res.status(404).json({ message: "QR code not found" });
      }

      const updatedQrCode = await storage.updateQrCode(id, updates);
      res.json(updatedQrCode);
    } catch (error) {
      res.status(400).json({ message: "Invalid input", error });
    }
  });

  app.delete("/api/qr-codes/:id", authenticateToken, async (req: any, res) => {
    try {
      const { id } = req.params;

      // Verify ownership
      const qrCode = await storage.getQrCode(id);
      if (!qrCode || qrCode.userId !== req.user.id) {
        return res.status(404).json({ message: "QR code not found" });
      }

      await storage.deleteQrCode(id);
      res.json({ message: "QR code deleted successfully" });
    } catch (error) {
      res.status(500).json({ message: "Server error", error });
    }
  });

  // QR Code redirect endpoint
  app.get("/qr/:shortCode", async (req, res) => {
    try {
      const { shortCode } = req.params;
      const qrCode = await storage.getQrCodeByShortCode(shortCode);

      if (!qrCode || !qrCode.isActive) {
        return res.status(404).json({ message: "QR code not found" });
      }

      // Track the scan
      const userAgent = req.headers['user-agent'] || '';
      const ipAddress = req.ip || req.connection.remoteAddress;

      await storage.createScan({
        qrCodeId: qrCode.id,
        ipAddress,
        userAgent,
        country: req.headers['cf-ipcountry'] as string || 'Unknown',
        city: req.headers['cf-ipcity'] as string || 'Unknown',
        device: userAgent.includes('Mobile') ? 'Mobile' : 'Desktop',
        browser: userAgent.includes('Chrome') ? 'Chrome' : 'Other',
        os: userAgent.includes('Windows') ? 'Windows' : userAgent.includes('Mac') ? 'Mac' : 'Other',
        referer: req.headers.referer,
      });

      res.redirect(qrCode.destinationUrl);
    } catch (error) {
      res.status(500).json({ message: "Server error", error });
    }
  });

  // Analytics routes
  app.get("/api/analytics/dashboard", authenticateToken, async (req: any, res) => {
    try {
      const stats = await storage.getUserScanStats(req.user.id);
      const qrCodes = await storage.getUserQrCodes(req.user.id);
      
      // Calculate monthly scans (last 30 days)
      const thirtyDaysAgo = new Date();
      thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);
      
      let monthlyScans = 0;
      for (const qrCode of qrCodes) {
        const analytics = await storage.getScanAnalytics(qrCode.id, thirtyDaysAgo, new Date());
        monthlyScans += analytics.totalScans;
      }

      res.json({
        totalQrCodes: stats.totalQrCodes,
        totalScans: stats.totalScans,
        monthlyScans,
        remainingQuota: req.user.qrCodeQuota - req.user.usedQuota,
      });
    } catch (error) {
      res.status(500).json({ message: "Server error", error });
    }
  });

  app.get("/api/analytics/qr-code/:id", authenticateToken, async (req: any, res) => {
    try {
      const { id } = req.params;
      
      // Verify ownership
      const qrCode = await storage.getQrCode(id);
      if (!qrCode || qrCode.userId !== req.user.id) {
        return res.status(404).json({ message: "QR code not found" });
      }

      const analytics = await storage.getScanAnalytics(id);
      res.json(analytics);
    } catch (error) {
      res.status(500).json({ message: "Server error", error });
    }
  });

  app.get("/api/analytics/charts", authenticateToken, async (req: any, res) => {
    try {
      const { timeRange = '7d' } = req.query;
      
      // Generate mock chart data for now
      const scanTrends = [
        { date: "Jan 1", scans: Math.floor(Math.random() * 100) + 20 },
        { date: "Jan 2", scans: Math.floor(Math.random() * 100) + 20 },
        { date: "Jan 3", scans: Math.floor(Math.random() * 100) + 20 },
        { date: "Jan 4", scans: Math.floor(Math.random() * 100) + 20 },
        { date: "Jan 5", scans: Math.floor(Math.random() * 100) + 20 },
        { date: "Jan 6", scans: Math.floor(Math.random() * 100) + 20 },
        { date: "Jan 7", scans: Math.floor(Math.random() * 100) + 20 },
        { date: "Jan 8", scans: Math.floor(Math.random() * 100) + 20 },
        { date: "Jan 9", scans: Math.floor(Math.random() * 100) + 20 },
        { date: "Jan 10", scans: Math.floor(Math.random() * 100) + 20 },
      ];
      
      const countries = [
        { country: "Russia", scans: 3245, percentage: 38 },
        { country: "United States", scans: 1879, percentage: 22 },
        { country: "Germany", scans: 1234, percentage: 15 },
        { country: "United Kingdom", scans: 987, percentage: 12 },
        { country: "Others", scans: 1094, percentage: 13 },
      ];
      
      const devices = [
        { device: "Mobile", scans: 6234, fill: "hsl(var(--chart-1))" },
        { device: "Desktop", scans: 1891, fill: "hsl(var(--chart-2))" },
        { device: "Tablet", scans: 314, fill: "hsl(var(--chart-3))" },
      ];
      
      res.json({ scanTrends, countries, devices });
    } catch (error) {
      res.status(500).json({ message: "Server error", error });
    }
  });

  // Activation key routes
  app.post("/api/activation-keys/use", authenticateToken, async (req: any, res) => {
    try {
      const { keyCode } = req.body;
      const success = await storage.useActivationKey(keyCode, req.user.id);
      
      if (!success) {
        return res.status(400).json({ message: "Invalid or expired activation key" });
      }

      res.json({ message: "Activation key used successfully" });
    } catch (error) {
      res.status(500).json({ message: "Server error", error });
    }
  });

  // Admin routes
  app.get("/api/admin/stats", authenticateToken, requireAdmin, async (req: any, res) => {
    try {
      const stats = await storage.getSystemStats();
      res.json(stats);
    } catch (error) {
      res.status(500).json({ message: "Server error", error });
    }
  });

  app.get("/api/admin/users", authenticateToken, requireAdmin, async (req: any, res) => {
    try {
      const users = await storage.getAllUsers();
      const usersWithoutPasswords = users.map(user => ({ ...user, password: undefined }));
      res.json(usersWithoutPasswords);
    } catch (error) {
      res.status(500).json({ message: "Server error", error });
    }
  });

  app.post("/api/admin/activation-keys", authenticateToken, requireAdmin, async (req: any, res) => {
    try {
      const keyData = z.object({
        qrCodeQuantity: z.number().min(1),
        expiresAt: z.string().optional(),
      }).parse(req.body);

      const activationKey = await storage.createActivationKey({
        qrCodeQuantity: keyData.qrCodeQuantity,
        expiresAt: keyData.expiresAt ? new Date(keyData.expiresAt) : undefined,
      });

      res.json(activationKey);
    } catch (error) {
      res.status(400).json({ message: "Invalid input", error });
    }
  });

  app.get("/api/admin/activation-keys", authenticateToken, requireAdmin, async (req: any, res) => {
    try {
      const keys = await storage.getUnusedActivationKeys();
      res.json(keys);
    } catch (error) {
      res.status(500).json({ message: "Server error", error });
    }
  });

  const httpServer = createServer(app);
  return httpServer;
}
