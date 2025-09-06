import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { formatDistanceToNow } from "date-fns";
import { apiRequest } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import type { QrCode } from "@shared/schema";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { 
  MoreHorizontal, 
  Edit, 
  Download, 
  Trash2, 
  ExternalLink,
  Copy 
} from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

interface QRCodeTableProps {
  qrCodes: QrCode[];
  isLoading?: boolean;
}

export function QRCodeTable({ qrCodes, isLoading }: QRCodeTableProps) {
  const { toast } = useToast();
  const queryClient = useQueryClient();

  const deleteMutation = useMutation({
    mutationFn: async (id: string) => {
      await apiRequest("DELETE", `/api/qr-codes/${id}`);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/qr-codes"] });
      toast({
        title: "Success",
        description: "QR code deleted successfully",
      });
    },
    onError: () => {
      toast({
        title: "Error",
        description: "Failed to delete QR code",
        variant: "destructive",
      });
    },
  });

  const copyShortUrl = (shortCode: string) => {
    const url = `${window.location.origin}/qr/${shortCode}`;
    navigator.clipboard.writeText(url);
    toast({
      title: "Copied!",
      description: "Short URL copied to clipboard",
    });
  };

  const downloadQR = (qrCode: QrCode) => {
    // Generate QR code image and download
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    canvas.width = 200;
    canvas.height = 200;
    
    // Simple QR code placeholder pattern
    ctx.fillStyle = '#000000';
    for (let i = 0; i < 200; i += 10) {
      for (let j = 0; j < 200; j += 10) {
        if ((i + j) % 20 === 0) {
          ctx.fillRect(i, j, 8, 8);
        }
      }
    }

    canvas.toBlob((blob) => {
      if (blob) {
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `${qrCode.name}-qr.png`;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
      }
    });
  };

  if (isLoading) {
    return (
      <div className="space-y-4">
        {[...Array(5)].map((_, i) => (
          <div key={i} className="h-16 bg-muted rounded-lg loading-skeleton" />
        ))}
      </div>
    );
  }

  if (qrCodes.length === 0) {
    return (
      <div className="text-center py-12">
        <p className="text-muted-foreground">No QR codes yet. Create your first one!</p>
      </div>
    );
  }

  return (
    <div className="overflow-x-auto">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead data-testid="header-qr-code">QR Code</TableHead>
            <TableHead data-testid="header-name">Name</TableHead>
            <TableHead data-testid="header-scans">Scans</TableHead>
            <TableHead data-testid="header-status">Status</TableHead>
            <TableHead data-testid="header-created">Created</TableHead>
            <TableHead data-testid="header-actions">Actions</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {qrCodes.map((qrCode) => (
            <TableRow key={qrCode.id} className="hover:bg-accent/50">
              <TableCell>
                <div className="w-12 h-12 qr-code-placeholder rounded border border-border" />
              </TableCell>
              <TableCell>
                <div>
                  <p className="font-medium text-foreground" data-testid={`qr-name-${qrCode.id}`}>
                    {qrCode.name}
                  </p>
                  <p className="text-sm text-muted-foreground truncate max-w-xs">
                    {qrCode.destinationUrl}
                  </p>
                  {qrCode.category && (
                    <Badge variant="secondary" className="mt-1 text-xs">
                      {qrCode.category}
                    </Badge>
                  )}
                </div>
              </TableCell>
              <TableCell>
                <span className="font-medium" data-testid={`scan-count-${qrCode.id}`}>
                  {qrCode.scanCount.toLocaleString()}
                </span>
              </TableCell>
              <TableCell>
                <Badge variant={qrCode.isActive ? "default" : "secondary"}>
                  {qrCode.isActive ? "Active" : "Inactive"}
                </Badge>
              </TableCell>
              <TableCell>
                <span className="text-muted-foreground">
                  {formatDistanceToNow(new Date(qrCode.createdAt), { addSuffix: true })}
                </span>
              </TableCell>
              <TableCell>
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button 
                      variant="ghost" 
                      size="icon"
                      data-testid={`actions-${qrCode.id}`}
                    >
                      <MoreHorizontal className="w-4 h-4" />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    <DropdownMenuItem onClick={() => copyShortUrl(qrCode.shortCode)}>
                      <Copy className="w-4 h-4 mr-2" />
                      Copy Short URL
                    </DropdownMenuItem>
                    <DropdownMenuItem onClick={() => window.open(qrCode.destinationUrl, '_blank')}>
                      <ExternalLink className="w-4 h-4 mr-2" />
                      Visit URL
                    </DropdownMenuItem>
                    <DropdownMenuItem>
                      <Edit className="w-4 h-4 mr-2" />
                      Edit
                    </DropdownMenuItem>
                    <DropdownMenuItem onClick={() => downloadQR(qrCode)}>
                      <Download className="w-4 h-4 mr-2" />
                      Download
                    </DropdownMenuItem>
                    <DropdownMenuItem 
                      onClick={() => deleteMutation.mutate(qrCode.id)}
                      className="text-destructive focus:text-destructive"
                    >
                      <Trash2 className="w-4 h-4 mr-2" />
                      Delete
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}
