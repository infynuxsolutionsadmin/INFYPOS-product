import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, ProductStatus } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service';
import { CreateProductDto } from './dto/create-product.dto';
import { FindProductsQueryDto } from './dto/find-products-query.dto';
import { UpdateProductDto } from './dto/update-product.dto';

@Injectable()
export class ProductsService {
  constructor(private readonly prisma: PrismaService) {}

  async create(
    tenantId: string,
    currentUserId: string,
    dto: CreateProductDto,
    userStoreId?: string | null,
    roleCode?: string,
  ) {
    if (dto.sellingPrice < 0 || dto.costPrice < 0) {
      throw new BadRequestException('Prices cannot be negative');
    }

    const skuExists = await this.prisma.product.findUnique({
      where: {
        tenantId_sku: {
          tenantId,
          sku: dto.sku,
        },
      },
    });

    if (skuExists) {
      throw new ConflictException(
        `Product with SKU "${dto.sku}" already exists in your company catalog. To stock it in another store, use Inventory → Add Inventory or Import CSV.`,
      );
    }

    if (dto.barcode) {
      const barcodeExists = await this.prisma.product.findUnique({
        where: {
          tenantId_barcode: {
            tenantId,
            barcode: dto.barcode,
          },
        },
      });

      if (barcodeExists) {
        throw new ConflictException('Product with this barcode already exists');
      }
    }

    const resolvedVatRate = this.resolveVat(dto.vatBand, dto.vatRate);
    if (resolvedVatRate === undefined) {
      throw new BadRequestException('Either vatBand or vatRate is required');
    }

    const {
      vatBand,
      vatRate,
      initialStock,
      quantityOnHand,
      minimumStock,
      maximumStock,
      reorderLevel,
      storeId,
      ...dataToSave
    } = dto;

    const resolvedInitialStock = initialStock ?? quantityOnHand ?? 0;
    const resolvedMinStock = minimumStock ?? 0;
    const resolvedMaxStock = maximumStock ?? 1000;
    const resolvedReorderLevel = reorderLevel ?? 0;

    const product = await this.prisma.product.create({
      data: {
        tenantId,
        createdBy: currentUserId,
        ...dataToSave,
        vatRate: resolvedVatRate,
      },
      select: this.getSelectFields(),
    });

    // Auto-create inventory for active stores
    // If the user is scoped to a specific store (e.g. Store Manager), strictly assign only to their store
    const isStoreScoped = Boolean(userStoreId && roleCode !== 'OWNER' && roleCode !== 'SYSTEM_ADMIN');
    const targetStoreId = isStoreScoped ? userStoreId : (dto.storeId || null);

    const stores = isStoreScoped && userStoreId
      ? await this.prisma.store.findMany({
          where: { tenantId, id: userStoreId, status: 'ACTIVE' },
          select: { id: true },
        })
      : await this.prisma.store.findMany({
          where: { tenantId, status: 'ACTIVE' },
          select: { id: true },
          orderBy: { createdAt: 'asc' },
        });

    const targetStores = targetStoreId
      ? stores.filter((s) => s.id === targetStoreId)
      : stores;

    for (const store of targetStores) {
      const initialQty = resolvedInitialStock;

      const inventory = await this.prisma.inventory.upsert({
        where: { storeId_productId: { storeId: store.id, productId: product.id } },
        create: {
          tenantId,
          storeId: store.id,
          productId: product.id,
          quantityOnHand: initialQty,
          reservedQuantity: 0,
          minimumStock: resolvedMinStock,
          maximumStock: resolvedMaxStock,
          reorderLevel: resolvedReorderLevel,
          status: 'ACTIVE',
        },
        update: {},
      });

      if (initialQty > 0) {
        await this.prisma.stockMovement.create({
          data: {
            tenantId,
            storeId: store.id,
            productId: product.id,
            inventoryId: inventory.id,
            referenceType: 'ADJUSTMENT',
            referenceId: `INIT-${product.sku}`,
            movementType: 'ADJUSTMENT',
            quantity: new Prisma.Decimal(initialQty),
            balanceBefore: new Prisma.Decimal(0),
            balanceAfter: new Prisma.Decimal(initialQty),
            remarks: 'Initial stock on product creation',
            performedBy: currentUserId,
          },
        });
      }
    }

    return this.findOne(tenantId, product.id);
  }

  async findAll(tenantId: string, query: FindProductsQueryDto) {
    const {
      page = 1,
      limit = 10,
      search,
      category,
      brand,
      status,
      sortBy = 'createdAt',
      sortOrder = 'desc',
    } = query;

    const skip = (page - 1) * limit;
    const where: any = { tenantId };

    if (status) {
      where.status = status;
    }
    if (query.storeId) {
      where.inventories = {
        some: {
          storeId: query.storeId,
          status: 'ACTIVE',
        },
      };
    }
    if (category) {
      where.category = category;
    }
    if (brand) {
      where.brand = brand;
    }

    if (search) {
      where.OR = [
        { name: { contains: search, mode: 'insensitive' } },
        { sku: { contains: search, mode: 'insensitive' } },
        { barcode: { contains: search, mode: 'insensitive' } },
        { category: { contains: search, mode: 'insensitive' } },
        { brand: { contains: search, mode: 'insensitive' } },
      ];
    }

    const [total, items] = await this.prisma.$transaction([
      this.prisma.product.count({ where }),
      this.prisma.product.findMany({
        where,
        skip,
        take: limit,
        orderBy: {
          [sortBy]: sortOrder,
        },
        select: this.getSelectFields(query.storeId),
      }),
    ]);

    const pages = Math.ceil(total / limit);

    return {
      items,
      pagination: {
        page,
        limit,
        total,
        pages,
      },
    };
  }

  async findOne(tenantId: string, id: string, storeId?: string | null) {
    const product = await this.prisma.product.findFirst({
      where: { id, tenantId },
      select: this.getSelectFields(storeId || undefined),
    });

    if (!product) {
      throw new NotFoundException('Product not found');
    }

    if (storeId) {
      const storeInventory = await this.prisma.inventory.findFirst({
        where: { storeId, productId: id },
      });
      if (!storeInventory) {
        throw new ForbiddenException('Product not found or not assigned to your store');
      }
    }

    return product;
  }

  async update(
    tenantId: string,
    id: string,
    currentUserId: string,
    dto: UpdateProductDto,
    storeId?: string | null,
  ) {
    const product = await this.prisma.product.findFirst({
      where: { id, tenantId },
    });

    if (!product) {
      throw new NotFoundException('Product not found');
    }

    if (storeId) {
      const storeInventory = await this.prisma.inventory.findFirst({
        where: { storeId, productId: id },
      });
      if (!storeInventory) {
        throw new ForbiddenException('You do not have permission to modify products from another store');
      }
    }

    const costPrice = dto.costPrice !== undefined ? dto.costPrice : Number(product.costPrice);
    const sellingPrice = dto.sellingPrice !== undefined ? dto.sellingPrice : Number(product.sellingPrice);

    if (sellingPrice < 0 || costPrice < 0) {
      throw new BadRequestException('Prices cannot be negative');
    }

    if (dto.sku && dto.sku !== product.sku) {
      const skuExists = await this.prisma.product.findUnique({
        where: {
          tenantId_sku: {
            tenantId,
            sku: dto.sku,
          },
        },
      });

      if (skuExists) {
        throw new ConflictException('Product with this SKU already exists');
      }
    }

    if (dto.barcode && dto.barcode !== product.barcode) {
      const barcodeExists = await this.prisma.product.findUnique({
        where: {
          tenantId_barcode: {
            tenantId,
            barcode: dto.barcode,
          },
        },
      });

      if (barcodeExists) {
        throw new ConflictException('Product with this barcode already exists');
      }
    }

    const resolvedVatRate = this.resolveVat(dto.vatBand, dto.vatRate);
    const { vatBand, vatRate, ...dataToUpdate } = dto;
    
    const updateData: any = {
      ...dataToUpdate,
      updatedBy: currentUserId,
    };
    
    if (resolvedVatRate !== undefined) {
      updateData.vatRate = resolvedVatRate;
    }

    await this.prisma.product.update({
      where: { id },
      data: updateData,
    });

    if (updateData.status) {
      await this.prisma.inventory.updateMany({
        where: { productId: id, tenantId },
        data: {
          status: updateData.status === ProductStatus.ACTIVE ? 'ACTIVE' : 'INACTIVE',
        },
      });
    }

    return this.findOne(tenantId, id);
  }

  async remove(tenantId: string, id: string, storeId?: string | null) {
    const product = await this.prisma.product.findFirst({
      where: { id, tenantId },
    });

    if (!product) {
      throw new NotFoundException('Product not found');
    }

    if (storeId) {
      const storeInventory = await this.prisma.inventory.findFirst({
        where: { storeId, productId: id },
      });
      if (!storeInventory) {
        throw new ForbiddenException('You do not have permission to delete products from another store');
      }
    }

    await this.prisma.$transaction([
      this.prisma.product.update({
        where: { id },
        data: { status: ProductStatus.INACTIVE },
      }),
      this.prisma.inventory.updateMany({
        where: { productId: id, tenantId },
        data: { status: 'INACTIVE' },
      }),
    ]);

    return this.findOne(tenantId, id);
  }

  async restore(tenantId: string, id: string) {
    const product = await this.prisma.product.findFirst({
      where: { id, tenantId },
    });

    if (!product) {
      throw new NotFoundException('Product not found');
    }

    await this.prisma.$transaction([
      this.prisma.product.update({
        where: { id },
        data: { status: ProductStatus.ACTIVE },
      }),
      this.prisma.inventory.updateMany({
        where: { productId: id, tenantId },
        data: { status: 'ACTIVE' },
      }),
    ]);

    return this.findOne(tenantId, id);
  }

  async permanentDelete(tenantId: string, id: string) {
    const product = await this.prisma.product.findFirst({
      where: { id, tenantId },
    });

    if (!product) {
      throw new NotFoundException('Product not found');
    }

    // Check if product has any sales transaction history
    const saleItemsCount = await this.prisma.saleItem.count({
      where: { productId: id },
    });
    const saleReturnCount = await this.prisma.saleReturnItem.count({
      where: { productId: id },
    });

    if (saleItemsCount > 0 || saleReturnCount > 0) {
      throw new BadRequestException(
        `Cannot permanently delete "${product.name}" because it is linked to ${saleItemsCount + saleReturnCount} completed sales transaction(s). To maintain financial tax audit compliance and receipt history, this product must remain Archived (Soft Deleted).`,
      );
    }

    // Safe catalog cleanup for products with NO sales history
    await this.prisma.stockMovement.deleteMany({ where: { productId: id } });
    await this.prisma.inventoryAdjustmentItem.deleteMany({ where: { productId: id } });
    await this.prisma.stockTransferItem.deleteMany({ where: { productId: id } });
    await this.prisma.goodsReceiptItem.deleteMany({ where: { productId: id } });
    await this.prisma.purchaseItem.deleteMany({ where: { productId: id } });
    await this.prisma.inventory.deleteMany({ where: { productId: id } });

    await this.prisma.product.delete({ where: { id } });

    return { message: 'Product permanently deleted', id };
  }

  async deleteAll(tenantId: string) {
    try {
      return await this.prisma.$transaction(async (tx) => {
        // 1. Verify that NO historical financial or operational records exist for this tenant's products
        const [hasSales, hasReturns, hasStockMovements, hasPurchases, hasReceipts, hasAdjustments, hasTransfers] =
          await Promise.all([
            tx.saleItem.findFirst({
              where: { product: { tenantId } },
              select: { id: true },
            }),
            tx.saleReturnItem.findFirst({
              where: { product: { tenantId } },
              select: { id: true },
            }),
            tx.stockMovement.findFirst({
              where: { tenantId },
              select: { id: true },
            }),
            tx.purchaseItem.findFirst({
              where: { product: { tenantId } },
              select: { id: true },
            }),
            tx.goodsReceiptItem.findFirst({
              where: { product: { tenantId } },
              select: { id: true },
            }),
            tx.inventoryAdjustmentItem.findFirst({
              where: { product: { tenantId } },
              select: { id: true },
            }),
            tx.stockTransferItem.findFirst({
              where: { product: { tenantId } },
              select: { id: true },
            }),
          ]);

        if (
          hasSales ||
          hasReturns ||
          hasStockMovements ||
          hasPurchases ||
          hasReceipts ||
          hasAdjustments ||
          hasTransfers
        ) {
          throw new BadRequestException(
            'Cannot purge product catalog: historical sales or operational records exist for this tenant. Products with transaction, purchasing, movement, or return history must be Archived (Soft Deleted) instead of hard-deleted to preserve legal audit compliance.',
          );
        }

        // 2. Only unlinked inventory records can be deleted
        await tx.inventory.deleteMany({
          where: { tenantId },
        });

        // 3. Delete unlinked products (PostgreSQL ON DELETE RESTRICT guarantees no orphaned records)
        const result = await tx.product.deleteMany({
          where: { tenantId },
        });

        return { deletedCount: result.count };
      });
    } catch (error: any) {
      if (error instanceof BadRequestException) {
        throw error;
      }
      // Safeguard: handle PostgreSQL foreign-key constraint violation outside the aborted transaction
      if (error?.code === 'P2003') {
        throw new BadRequestException(
          'Cannot purge product catalog: one or more products are referenced by historical operational records.',
        );
      }
      throw error;
    }
  }

  private getSelectFields(storeId?: string) {
    return {
      id: true,
      sku: true,
      barcode: true,
      name: true,
      description: true,
      category: true,
      brand: true,
      unit: true,
      costPrice: true,
      sellingPrice: true,
      vatRate: true,
      imageUrl: true,
      trackInventory: true,
      status: true,
      createdBy: true,
      updatedBy: true,
      createdAt: true,
      updatedAt: true,
      inventories: {
        where: {
          status: 'ACTIVE' as const,
          ...(storeId ? { storeId } : {}),
        },
        select: {
          id: true,
          storeId: true,
          quantityOnHand: true,
          reservedQuantity: true,
          minimumStock: true,
          maximumStock: true,
          reorderLevel: true,
          status: true,
        },
      },
    };
  }

  async bulkImport(tenantId: string, currentUserId: string, products: any[], targetStoreId?: string) {
    let imported = 0;
    let skipped = 0;
    const errors: string[] = [];

    const [existingProducts, stores, existingInv] = await Promise.all([
      this.prisma.product.findMany({
        where: { tenantId },
        select: { id: true, sku: true, barcode: true },
      }),
      this.prisma.store.findMany({
        where: { tenantId, status: 'ACTIVE' },
        select: { id: true, code: true, name: true },
      }),
      this.prisma.inventory.findMany({
        where: { tenantId },
        select: { storeId: true, productId: true },
      }),
    ]);

    const existingSkus = new Set(existingProducts.map(p => p.sku.toUpperCase()));
    const existingSkuToId = new Map(existingProducts.map(p => [p.sku.toUpperCase(), p.id]));
    const existingBarcodes = new Set(
      existingProducts.filter(p => p.barcode).map(p => p.barcode!.toUpperCase())
    );
    const existingKeys = new Set(existingInv.map(i => `${i.storeId}_${i.productId}`));
    const seenStoreProductKeys = new Set(existingKeys);

    const validItemsToInsert: any[] = [];
    let assignedExistingCount = 0;
    const skuMapToInventory = new Map<string, {
      quantityOnHand: number;
      minimumStock: number;
      maximumStock: number;
      reorderLevel: number;
      storeCode?: string;
    }>();

    for (let index = 0; index < products.length; index++) {
      const item = products[index];
      const rowNum = index + 1;

      if (!item.name || typeof item.name !== 'string' || item.name.trim() === '') {
        errors.push(`Row ${rowNum}: Product name is required.`);
        skipped++;
        continue;
      }

      const name = item.name.trim();
      const sellingPrice = parseFloat(item.sellingPrice) || 0;
      const costPrice = parseFloat(item.costPrice) || 0;
      const vatRate = item.vatRate !== undefined ? parseFloat(item.vatRate) : 20;

      let sku = item.sku ? String(item.sku).trim().toUpperCase() : '';
      if (!sku) {
        sku = 'PRD-' + Math.floor(100000 + Math.random() * 900000);
        while (existingSkus.has(sku)) {
          sku = 'PRD-' + Math.floor(100000 + Math.random() * 900000);
        }
      }

      const parseStock = (val: any, fallback: number) => {
        if (val !== undefined && val !== null && String(val).trim() !== '') {
          const num = parseInt(String(val), 10);
          if (!isNaN(num) && num >= 0) return num;
        }
        return fallback;
      };

      const initialStock = parseStock(item.initialStock ?? item.quantityOnHand ?? item.stock ?? item.qty, 100);
      const minimumStock = parseStock(item.minimumStock ?? item.minStock, 5);
      const maximumStock = parseStock(item.maximumStock ?? item.maxStock, 1000);
      const reorderLevel = parseStock(item.reorderLevel ?? item.reorder, 10);
      const storeCode = item.storeCode
        ? String(item.storeCode).trim()
        : item.storeName
        ? String(item.storeName).trim()
        : item.storeId
        ? String(item.storeId).trim()
        : item.store
        ? String(item.store).trim()
        : undefined;

      // If SKU already exists in the company catalog, allow assigning it to a new store that doesn't stock it yet
      const existingProductId = existingSkuToId.get(sku);
      if (existingProductId) {
        let targetStore: { id: string; code: string; name: string } | undefined;
        if (targetStoreId && targetStoreId !== 'NONE' && targetStoreId !== 'FROM_CSV') {
          targetStore = stores.find((s) => s.id === targetStoreId);
        } else if (storeCode) {
          const upper = storeCode.toUpperCase();
          targetStore = stores.find(
            (s) =>
              s.code.toUpperCase() === upper ||
              s.name.toUpperCase() === upper ||
              s.id.toUpperCase() === upper,
          );
        }

        if (targetStore && !seenStoreProductKeys.has(`${targetStore.id}_${existingProductId}`)) {
          seenStoreProductKeys.add(`${targetStore.id}_${existingProductId}`);
          skuMapToInventory.set(sku, {
            quantityOnHand: initialStock,
            minimumStock,
            maximumStock,
            reorderLevel,
            storeCode,
          });
          assignedExistingCount++;
          continue;
        }

        errors.push(`Row ${rowNum} (${name}): SKU '${sku}' already exists${targetStore ? ` in store ${targetStore.name}` : ''}.`);
        skipped++;
        continue;
      }

      if (existingSkus.has(sku)) {
        errors.push(`Row ${rowNum} (${name}): SKU '${sku}' already exists.`);
        skipped++;
        continue;
      }

      let barcode = item.barcode ? String(item.barcode).trim().toUpperCase() : null;
      if (barcode && existingBarcodes.has(barcode)) {
        errors.push(`Row ${rowNum} (${name}): Barcode '${barcode}' already exists.`);
        skipped++;
        continue;
      }

      existingSkus.add(sku);
      if (barcode) existingBarcodes.add(barcode);

      skuMapToInventory.set(sku, {
        quantityOnHand: initialStock,
        minimumStock,
        maximumStock,
        reorderLevel,
        storeCode,
      });

      validItemsToInsert.push({
        tenantId,
        createdBy: currentUserId,
        name,
        sku,
        barcode,
        sellingPrice,
        costPrice,
        vatRate,
        category: item.category || 'General',
        brand: item.brand || null,
        unit: item.unit || 'pcs',
        description: item.description || null,
        status: ProductStatus.ACTIVE,
        trackInventory: true,
      });
    }

    // High-performance batch insert in chunks of 500
    let newProductsInserted = 0;
    const BATCH_SIZE = 500;
    for (let i = 0; i < validItemsToInsert.length; i += BATCH_SIZE) {
      const batch = validItemsToInsert.slice(i, i + BATCH_SIZE);
      const res = await this.prisma.product.createMany({
        data: batch,
        skipDuplicates: true,
      });
      newProductsInserted += res.count;
    }
    imported += newProductsInserted + assignedExistingCount;

    // Auto-create Inventory records for imported SKUs
    const importedSkus = Array.from(skuMapToInventory.keys());
    if (stores.length > 0 && importedSkus.length > 0) {
      const importedProducts = await this.prisma.product.findMany({
        where: { tenantId, sku: { in: importedSkus } },
        select: { id: true, sku: true },
      });

      const invToCreate: any[] = [];

      for (const prod of importedProducts) {
        const invSettings = skuMapToInventory.get(prod.sku.toUpperCase());
        const rawQty = invSettings?.quantityOnHand ?? 100;
        const minimumStock = invSettings?.minimumStock ?? 5;
        const maximumStock = invSettings?.maximumStock ?? 1000;
        const reorderLevel = invSettings?.reorderLevel ?? 10;
        const specifiedStore = invSettings?.storeCode?.trim().toUpperCase();

        for (const store of stores) {
          const key = `${store.id}_${prod.id}`;
          if (!existingKeys.has(key)) {
            let shouldCreate = false;
            let qty = 0;
            if (targetStoreId && targetStoreId !== 'NONE' && targetStoreId !== 'FROM_CSV') {
              // User explicitly selected this store: only assign to this store
              if (store.id === targetStoreId) {
                shouldCreate = true;
                qty = rawQty;
              }
            } else if (targetStoreId === 'NONE') {
              // No store assigned: assign 0 stock to all active stores
              shouldCreate = true;
              qty = 0;
            } else if (specifiedStore) {
              // Row in CSV specifies a store code/name: only assign to matching store
              if (
                store.code.toUpperCase() === specifiedStore ||
                store.name.toUpperCase() === specifiedStore ||
                store.id.toUpperCase() === specifiedStore
              ) {
                shouldCreate = true;
                qty = rawQty;
              }
            } else {
              // No store specified or selected: assign 0 stock to all active stores
              shouldCreate = true;
              qty = 0;
            }

            if (shouldCreate) {
              invToCreate.push({
                tenantId,
                storeId: store.id,
                productId: prod.id,
                quantityOnHand: qty,
                reservedQuantity: 0,
                minimumStock,
                maximumStock,
                reorderLevel,
                status: 'ACTIVE',
              });
              existingKeys.add(key);
            }
          }
        }
      }

      for (let i = 0; i < invToCreate.length; i += BATCH_SIZE) {
        await this.prisma.inventory.createMany({
          data: invToCreate.slice(i, i + BATCH_SIZE),
          skipDuplicates: true,
        });
      }
    }

    return {
      importedCount: imported,
      skippedCount: skipped + (validItemsToInsert.length - newProductsInserted),
      totalProcessed: products.length,
      errors: errors.slice(0, 50),
    };
  }

  private resolveVat(vatBand?: string, vatRate?: number): number | undefined {
    if (vatBand !== undefined && vatRate !== undefined) {
      throw new BadRequestException('Provide either vatBand or vatRate, not both');
    }

    if (vatBand !== undefined) {
      switch (vatBand) {
        case 'STANDARD': return 20;
        case 'REDUCED': return 5;
        case 'ZERO': return 0;
        default: throw new BadRequestException('Invalid vatBand');
      }
    }

    if (vatRate !== undefined) {
      return vatRate;
    }

    return undefined;
  }
}
