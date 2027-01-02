import client from './client';
import type { Product, FindProductsQuery, PaginatedProducts, BackendResponse } from '../types/product';
import { isDesktopApp, queryLocalDb, syncProductsToLocalDb } from '../services/localDb';
import { useAuthStore } from '../stores/authStore';

const resolveActiveStoreId = (explicitStoreId?: string) =>
  explicitStoreId || useAuthStore.getState().pairedStoreId || useAuthStore.getState().user?.storeId || undefined;

/**
 * GET /products
 * Query params: page, limit, search, category, brand, status, sortBy, sortOrder
 * Requires permission: products.read
 */
export const getProducts = async (query?: FindProductsQuery): Promise<PaginatedProducts> => {
  if (isDesktopApp()) {
    const limit = query?.limit || 24;
    const page = query?.page || 1;
    const offset = (page - 1) * limit;
    const search = query?.search?.toLowerCase() || '';
    const category = query?.category || '';

    const reqStatus = query?.status || 'ACTIVE';
    let sql = "SELECT * FROM products WHERE status = 'ACTIVE'";
    let countSql = "SELECT COUNT(*) as total FROM products WHERE status = 'ACTIVE'";
    const params: any[] = [];

    if (reqStatus && reqStatus !== 'ACTIVE') {
      sql = 'SELECT * FROM products WHERE status = ?';
      countSql = 'SELECT COUNT(*) as total FROM products WHERE status = ?';
      params.push(reqStatus);
    }

    if (search) {
      sql += ' AND (id = ? OR LOWER(name) LIKE ? OR LOWER(sku) LIKE ? OR LOWER(barcode) LIKE ? OR LOWER(categoryId) LIKE ?)';
      countSql += ' AND (id = ? OR LOWER(name) LIKE ? OR LOWER(sku) LIKE ? OR LOWER(barcode) LIKE ? OR LOWER(categoryId) LIKE ?)';
      const term = `%${search}%`;
      params.push(search, term, term, term, term);
    }
    
    if (category) {
      sql += ' AND categoryId = ?';
      countSql += ' AND categoryId = ?';
      params.push(category);
    }

    sql += ' LIMIT ? OFFSET ?';
    
    try {
      const items = await queryLocalDb(sql, ...params, limit, offset);
      const [{ total }] = await queryLocalDb(countSql, ...params);
      
      // Auto-sync catalog from cloud if local DB is completely empty
      if (total === 0 && !search && !category && isDesktopApp()) {
        console.log('Local catalog is empty, fetching from cloud...');
        try {
          const activeStoreId = resolveActiveStoreId();
          const response = await client.get<BackendResponse<PaginatedProducts>>('/products', {
            params: { status: 'ACTIVE', limit: 10000, storeId: activeStoreId },
          });
          const cloudItems = response.data.data.items || [];

          await syncProductsToLocalDb(cloudItems, activeStoreId);

          const syncedItems = await queryLocalDb(sql, ...params, limit, offset);
          const [{ total: syncedTotal }] = await queryLocalDb(countSql, ...params);

          return {
            items: syncedItems.map((row: any) => ({
              ...row,
              sellingPrice: row.price,
              category: row.categoryId,
              stockQuantity: row.stockQuantity !== undefined ? parseFloat(row.stockQuantity) : 0,
            })),
            pagination: {
              total: syncedTotal,
              pages: Math.ceil(syncedTotal / limit),
              page: 1,
              limit
            }
          };
        } catch (cloudErr) {
          console.error('Failed to auto-sync catalog from cloud:', cloudErr);
        }
      }

      return {
        items: items.map((row: any) => ({
          ...row,
          sellingPrice: row.price,
          category: row.categoryId,
          stockQuantity: row.stockQuantity !== undefined ? parseFloat(row.stockQuantity) : 0,
        })),
        pagination: {
          total,
          pages: Math.ceil(total / limit),
          page,
          limit
        }
      };
    } catch (err) {
      console.error('Local DB products search failed:', err);
      // Fallback to online API if local db fails
    }
  }

  const response = await client.get<BackendResponse<PaginatedProducts>>('/products', {
    params: {
      ...query,
      storeId: resolveActiveStoreId((query as any)?.storeId),
      status: query?.status ?? 'ACTIVE',
      limit: query?.limit ?? 50,
    },
  });
  return response.data.data;
};

/**
 * GET /products/:id
 * Requires permission: products.read
 */
export const getProduct = async (id: string): Promise<Product> => {
  if (isDesktopApp()) {
    try {
      const rows = await queryLocalDb('SELECT * FROM products WHERE id = ?', id);
      if (rows && rows.length > 0) {
        const row = rows[0];
        return {
          ...row,
          sellingPrice: row.price,
          category: row.categoryId,
          stockQuantity: row.stockQuantity !== undefined ? parseFloat(row.stockQuantity) : 0,
        };
      }
    } catch {
      // fallback to online
    }
  }
  const response = await client.get<BackendResponse<Product>>(`/products/${id}`);
  return response.data.data;
};
