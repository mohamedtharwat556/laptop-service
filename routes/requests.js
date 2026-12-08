const express = require('express');
const router = express.Router();
const { createClient } = require('@supabase/supabase-js');

// Initialize Supabase client
const supabaseUrl = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
const supabaseKey = process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY;
const supabase = createClient(supabaseUrl, supabaseKey);

// Get all requests
router.get('/', async (req, res) => {
    try {
        console.log('📋 GET /api/requests');
        const { data, error } = await supabase.from('requests').select('*').is('deleted_at', null).order('created_at', { ascending: false });
        if (error) throw error;

        // Convert snake_case to camelCase
        const converted = (data || []).map(item => ({
            id: item.id,
            requestNumber: item.request_number,
            requestType: item.request_type || 'single',
            fullName: item.full_name,
            phone: item.phone,
            email: item.email,
            referralCode: item.referral_code || '',
            deviceType: item.device_type,
            recordedBy: item.recorded_by,
            laptopBrand: item.laptop_brand,
            laptopModel: item.laptop_model,
            serialNumber: item.serial_number,
            batteryWearPct: item.battery_wear_pct,
            diskHealth: item.disk_health,
            diskTempC: item.disk_temp_c,
            cpuModel: item.cpu_model,
            ramType: item.ram_type,
            ramSpeedMhz: item.ram_speed_mhz,
            motherboardModel: item.motherboard_model,
            gpuModel: item.gpu_model,
            cpuTempC: item.cpu_temp_c,
            receivedDate: item.received_date,
            problemDescription: item.problem_description,
            priority: item.priority,
            status: item.status,
            severity: item.severity,
            cost: item.cost,
            estimatedCompletionDate: item.estimated_completion_date,
            deviceImage: item.device_image,
            repairImages: item.repair_images,
            replacementParts: item.replacement_parts,
            notes: item.notes,
            technicianNotes: item.technician_notes,
            technician: item.technician,
            adminReply: item.admin_reply,
            createdAt: item.created_at,
            updatedAt: item.updated_at,
            deletedAt: item.deleted_at
        }));

        res.json(converted);
    } catch (error) {
        console.error('Error fetching requests:', error);
        res.status(500).json({ error: error.message });
    }
});

// Soft delete request
router.put('/:id/soft-delete', async (req, res) => {
    try {
        console.log('🗑️ Soft deleting request:', req.params.id);
        const { data, error } = await supabase.from('requests').update({ deleted_at: new Date().toISOString() }).eq('id', req.params.id).select();
        if (error) throw error;
        if (!data || data.length === 0) return res.status(404).json({ error: 'Request not found' });
        res.json(data[0]);
    } catch (error) {
        console.error('Error soft deleting request:', error);
        res.status(500).json({ error: error.message });
    }
});

// Restore request
router.put('/:id/restore', async (req, res) => {
    try {
        console.log('♻️ Restoring request:', req.params.id);
        const { data, error } = await supabase.from('requests').update({ deleted_at: null }).eq('id', req.params.id).select();
        if (error) throw error;
        if (!data || data.length === 0) return res.status(404).json({ error: 'Request not found' });
        res.json(data[0]);
    } catch (error) {
        console.error('Error restoring request:', error);
        res.status(500).json({ error: error.message });
    }
});

// Get all trash (deleted items) - MUST come before /:id route
router.get('/trash', async (req, res) => {
    try {
        console.log('📋 GET /api/requests/trash');
        const { data, error } = await supabase.from('requests').select('*').not('deleted_at', 'is', null).order('deleted_at', { ascending: false });
        if (error) {
            console.error('Supabase error:', error);
            throw error;
        }

        // Convert snake_case to camelCase
        const converted = (data || []).map(item => ({
            id: item.id,
            requestNumber: item.request_number,
            requestType: item.request_type || 'single',
            fullName: item.full_name,
            phone: item.phone,
            email: item.email,
            referralCode: item.referral_code || '',
            deviceType: item.device_type,
            recordedBy: item.recorded_by,
            laptopBrand: item.laptop_brand,
            laptopModel: item.laptop_model,
            serialNumber: item.serial_number,
            batteryWearPct: item.battery_wear_pct,
            diskHealth: item.disk_health,
            diskTempC: item.disk_temp_c,
            cpuModel: item.cpu_model,
            ramType: item.ram_type,
            ramSpeedMhz: item.ram_speed_mhz,
            motherboardModel: item.motherboard_model,
            gpuModel: item.gpu_model,
            cpuTempC: item.cpu_temp_c,
            receivedDate: item.received_date,
            problemDescription: item.problem_description,
            priority: item.priority,
            status: item.status,
            cost: item.cost,
            estimatedCompletionDate: item.estimated_completion_date,
            deviceImage: item.device_image,
            repairImages: item.repair_images,
            replacementParts: item.replacement_parts,
            notes: item.notes,
            technicianNotes: item.technician_notes,
            technician: item.technician,
            adminReply: item.admin_reply,
            createdAt: item.created_at,
            updatedAt: item.updated_at,
            deletedAt: item.deleted_at
        }));
        
        res.json(converted);
    } catch (error) {
        console.error('Error fetching trash requests:', error);
        res.status(500).json({ error: error.message });
    }
});

// Create request
router.post('/', async (req, res) => {
    try {
        console.log('📝 POST /api/requests - Request body:', req.body);

        // Generate request number based on request type
        const requestType = req.body.requestType || 'single';
        let requestNumber;

        if (requestType === 'hikvision') {
            // Generate Hikvision request number (Hik1, Hik2, etc.)
            const { data: existingHikvisionRequests } = await supabase
                .from('requests')
                .select('request_number')
                .eq('request_type', 'hikvision')
                .order('created_at', { ascending: false })
                .limit(1);

            let nextNumber = 1;
            if (existingHikvisionRequests && existingHikvisionRequests.length > 0) {
                const lastRequestNumber = existingHikvisionRequests[0].request_number;
                const match = lastRequestNumber.match(/Hik(\d+)/);
                if (match) {
                    nextNumber = parseInt(match[1]) + 1;
                }
            }
            requestNumber = `Hik${nextNumber}`;
        } else {
            // Generate normal YAS request number
            const { data: existingRequests } = await supabase
                .from('requests')
                .select('request_number')
                .order('created_at', { ascending: false })
                .limit(50); // Get more to find the highest number

            let nextNumber = 1;
            if (existingRequests && existingRequests.length > 0) {
                // Find the highest number from all existing requests (excluding Hikvision)
                let maxNumber = 0;
                existingRequests.forEach(req => {
                    // Skip Hikvision requests
                    if (req.request_type === 'hikvision') return;
                    
                    const match = req.request_number?.match(/(\d+)/);
                    if (match) {
                        const num = parseInt(match[1]);
                        if (num > maxNumber) maxNumber = num;
                    }
                });
                nextNumber = maxNumber + 1;
            }
            requestNumber = `YAS ${nextNumber}`;
        }

        const newRequest = {
            request_number: requestNumber,
            request_type: requestType,
            full_name: req.body.fullName || req.body.full_name,
            phone: req.body.phone,
            email: req.body.email || '',
            referral_code: req.body.referralCode || req.body.referral_code || '',
            recorded_by: req.body.recordedBy || req.body.recorded_by || null,
            laptop_brand: req.body.laptopBrand || req.body.laptop_brand,
            laptop_model: req.body.laptopModel || req.body.laptop_model,
            serial_number: req.body.serialNumber || req.body.serial_number,
            received_date: req.body.receivedDate || req.body.received_date,
            problem_description: req.body.problemDescription || req.body.problem_description,
            status: req.body.status || 'Received',
            priority: req.body.priority || 'Medium',
            cost: req.body.cost || 0,
            device_image: req.body.deviceImage || null,
            created_at: new Date().toISOString(),
            updated_at: new Date().toISOString()
        };

        // Add optional fields if provided
        if (req.body.adminReply !== undefined) newRequest.admin_reply = req.body.adminReply;
        if (req.body.estimatedCompletionDate !== undefined) newRequest.estimated_completion_date = req.body.estimatedCompletionDate;
        if (req.body.severity !== undefined) newRequest.severity = req.body.severity;
        if (req.body.notes !== undefined) newRequest.notes = req.body.notes;

        // Hardware readings from HWiNFO, all optional.
        const hardwareFields = {
            batteryWearPct: 'battery_wear_pct',
            diskHealth: 'disk_health',
            diskTempC: 'disk_temp_c',
            cpuModel: 'cpu_model',
            ramType: 'ram_type',
            ramSpeedMhz: 'ram_speed_mhz',
            motherboardModel: 'motherboard_model',
            gpuModel: 'gpu_model',
            cpuTempC: 'cpu_temp_c'
        };
        Object.keys(hardwareFields).forEach(key => {
            const value = req.body[key];
            if (value !== undefined && value !== null && value !== '') {
                newRequest[hardwareFields[key]] = value;
            }
        });

        console.log('📝 Inserting request to Supabase:', newRequest);
        let { data, error } = await supabase.from('requests').insert([newRequest]).select();

        // The hardware columns arrive with their own migration. Until it runs, a request
        // that carries them must still save, so drop them and retry once.
        if (error && Object.keys(hardwareFields).some(key => newRequest[hardwareFields[key]] !== undefined)) {
            console.warn('⚠️ Retrying the insert without HWiNFO fields:', error.message);
            const fallback = { ...newRequest };
            Object.keys(hardwareFields).forEach(key => { delete fallback[hardwareFields[key]]; });
            const retry = await supabase.from('requests').insert([fallback]).select();
            data = retry.data;
            error = retry.error;
        }

        if (error) {
            console.error('❌ Supabase error:', error);
            throw error;
        }
        console.log('✅ Request inserted successfully:', data[0]);
        
        // Convert response to camelCase for consistency
        const responseData = data[0];
        const camelCaseResponse = {
            id: responseData.id,
            requestNumber: responseData.request_number,
            fullName: responseData.full_name,
            phone: responseData.phone,
            email: responseData.email || '',
            referralCode: responseData.referral_code || '',
            deviceType: responseData.device_type,
            recordedBy: responseData.recorded_by,
            laptopBrand: responseData.laptop_brand,
            laptopModel: responseData.laptop_model,
            serialNumber: responseData.serial_number,
            batteryWearPct: responseData.battery_wear_pct,
            diskHealth: responseData.disk_health,
            diskTempC: responseData.disk_temp_c,
            cpuModel: responseData.cpu_model,
            ramType: responseData.ram_type,
            ramSpeedMhz: responseData.ram_speed_mhz,
            motherboardModel: responseData.motherboard_model,
            gpuModel: responseData.gpu_model,
            cpuTempC: responseData.cpu_temp_c,
            receivedDate: responseData.received_date,
            problemDescription: responseData.problem_description,
            priority: responseData.priority,
            status: responseData.status,
            severity: responseData.severity,
            cost: responseData.cost,
            estimatedCompletionDate: responseData.estimated_completion_date,
            deviceImage: responseData.device_image,
            repairImages: responseData.repair_images,
            replacementParts: responseData.replacement_parts,
            notes: responseData.notes,
            technicianNotes: responseData.technician_notes,
            technician: responseData.technician,
            adminReply: responseData.admin_reply,
            createdAt: responseData.created_at,
            updatedAt: responseData.updated_at,
            deletedAt: responseData.deleted_at
        };
        
        res.status(201).json(camelCaseResponse);
    } catch (error) {
        console.error('❌ POST /api/requests error:', error);
        res.status(500).json({ error: error.message });
    }
});

// Get request by ID
router.get('/:id', async (req, res) => {
    try {
        const { data, error } = await supabase.from('requests').select('*').eq('id', req.params.id).single();
        if (error) throw error;
        if (!data) return res.status(404).json({ error: 'Request not found' });
        res.json(data);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// Update request
router.put('/:id', async (req, res) => {
    try {
        console.log('📝 PUT /api/requests/:id - Request body:', req.body);
        
        // Convert camelCase to snake_case for Supabase
        const snakeCaseData = {};
        const bodyKeys = Object.keys(req.body);
        
        bodyKeys.forEach(key => {
            if (key === 'adminReply') snakeCaseData.admin_reply = req.body[key];
            else if (key === 'estimatedCompletionDate') snakeCaseData.estimated_completion_date = req.body[key];
            else if (key === 'receivedDate') snakeCaseData.received_date = req.body[key];
            else if (key === 'laptopBrand') snakeCaseData.laptop_brand = req.body[key];
            else if (key === 'laptopModel') snakeCaseData.laptop_model = req.body[key];
            else if (key === 'serialNumber') snakeCaseData.serial_number = req.body[key];
            else if (key === 'problemDescription') snakeCaseData.problem_description = req.body[key];
            else if (key === 'deviceImage') snakeCaseData.device_image = req.body[key];
            else if (key === 'repairImages') snakeCaseData.repair_images = req.body[key];
            else if (key === 'replacementParts') snakeCaseData.replacement_parts = req.body[key];
            else if (key === 'technicianNotes') snakeCaseData.technician_notes = req.body[key];
            else if (key === 'technician') snakeCaseData.technician = req.body[key];
            else if (key === 'requestType') snakeCaseData.request_type = req.body[key];
            else if (key === 'recordedBy') snakeCaseData.recorded_by = req.body[key];
            else if (key === 'severity') snakeCaseData.severity = req.body[key];
            else if (key === 'notes') snakeCaseData.notes = req.body[key];
            else if (key === 'batteryWearPct') snakeCaseData.battery_wear_pct = req.body[key];
            else if (key === 'diskHealth') snakeCaseData.disk_health = req.body[key];
            else if (key === 'diskTempC') snakeCaseData.disk_temp_c = req.body[key];
            else if (key === 'cpuModel') snakeCaseData.cpu_model = req.body[key];
            else if (key === 'ramType') snakeCaseData.ram_type = req.body[key];
            else if (key === 'ramSpeedMhz') snakeCaseData.ram_speed_mhz = req.body[key];
            else if (key === 'motherboardModel') snakeCaseData.motherboard_model = req.body[key];
            else if (key === 'gpuModel') snakeCaseData.gpu_model = req.body[key];
            else if (key === 'cpuTempC') snakeCaseData.cpu_temp_c = req.body[key];
            else snakeCaseData[key] = req.body[key];
        });
        
        const updateData = { ...snakeCaseData, updated_at: new Date().toISOString() };
        console.log('📝 Update data for Supabase:', updateData);

        const { data, error } = await supabase.from('requests').update(updateData).eq('id', req.params.id).select();
        if (error) throw error;
        if (!data || data.length === 0) return res.status(404).json({ error: 'Request not found' });
        res.json(data[0]);
    } catch (error) {
        console.error('Error updating request:', error);
        res.status(500).json({ error: error.message });
    }
});

// Delete request
router.delete('/:id', async (req, res) => {
    try {
        const { error } = await supabase.from('requests').delete().eq('id', req.params.id);
        if (error) throw error;
        res.json({ success: true });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// Delete all requests
router.delete('/', async (req, res) => {
    try {
        const { error } = await supabase.from('requests').delete().not('id', 'is', null);
        if (error) throw error;
        res.json({ message: 'All requests deleted successfully' });
    } catch (error) {
        console.error('Error deleting all requests:', error);
        res.status(500).json({ error: 'Failed to delete all requests' });
    }
});

// Convert request to bulk request
router.post('/:id/convert-to-bulk', async (req, res) => {
    try {
        console.log(' Converting request to bulk request:', req.params.id);

        // Get the original request
        const { data: originalRequest, error: fetchError } = await supabase
            .from('requests')
            .select('*')
            .eq('id', req.params.id)
            .is('deleted_at', null)
            .single();

        if (fetchError) throw fetchError;
        if (!originalRequest) return res.status(404).json({ error: 'Request not found or already converted' });

        // Generate BULK request number
        const { data: existingBulkRequests } = await supabase
            .from('bulk_requests')
            .select('request_number')
            .order('created_at', { ascending: false })
            .limit(1);

        let nextNumber = 1;
        if (existingBulkRequests && existingBulkRequests.length > 0) {
            const lastRequestNumber = existingBulkRequests[0].request_number;
            const match = lastRequestNumber.match(/BULK (\d+)/);
            if (match) {
                nextNumber = parseInt(match[1]) + 1;
            }
        }
        const requestNumber = `BULK ${nextNumber}`;

        // Create bulk request
        const newBulkRequest = {
            request_number: requestNumber,
            customer_name: originalRequest.full_name,
            customer_phone: originalRequest.phone,
            customer_email: originalRequest.email || '',
            device_count: 1,
            status: originalRequest.status,
            priority: originalRequest.priority,
            cost: originalRequest.cost || 0,
            notes: originalRequest.notes || '',
            admin_reply: originalRequest.admin_reply || null,
            technician: originalRequest.technician || null,
            estimated_completion_date: originalRequest.estimated_completion_date || null,
            created_at: originalRequest.created_at,
            updated_at: new Date().toISOString()
        };

        const { data: bulkRequest, error: bulkError } = await supabase
            .from('bulk_requests')
            .insert([newBulkRequest])
            .select();

        if (bulkError) throw bulkError;

        // Create device for the bulk request
        const newDevice = {
            bulk_request_id: bulkRequest[0].id,
            device_number: 1,
            laptop_brand: originalRequest.laptop_brand,
            laptop_model: originalRequest.laptop_model,
            serial_number: originalRequest.serial_number,
            received_date: originalRequest.received_date,
            priority: originalRequest.priority,
            problem_description: originalRequest.problem_description,
            device_image: originalRequest.device_image || null,
            status: originalRequest.status,
            admin_reply: originalRequest.admin_reply || null,
            cost: originalRequest.cost || 0,
            technician: originalRequest.technician || null,
            estimated_completion_date: originalRequest.estimated_completion_date || null,
            created_at: originalRequest.created_at,
            updated_at: new Date().toISOString()
        };

        const { data: device, error: deviceError } = await supabase
            .from('bulk_request_devices')
            .insert([newDevice])
            .select();

        if (deviceError) throw deviceError;

        // Soft delete the original request
        await supabase
            .from('requests')
            .update({ deleted_at: new Date().toISOString() })
            .eq('id', req.params.id);

        res.status(201).json({
            bulkRequest: bulkRequest[0],
            device: device[0],
            message: 'Request converted to bulk request successfully'
        });
    } catch (error) {
        console.error('Error converting request to bulk request:', error);
        res.status(500).json({ error: error.message });
    }
});

// Convert request to company request
router.post('/:id/convert-to-company', async (req, res) => {
    try {
        console.log(' Converting request to company request:', req.params.id);

        // Get the original request
        const { data: originalRequest, error: fetchError } = await supabase
            .from('requests')
            .select('*')
            .eq('id', req.params.id)
            .is('deleted_at', null)
            .single();

        if (fetchError) throw fetchError;
        if (!originalRequest) return res.status(404).json({ error: 'Request not found or already converted' });

        // Generate company request number
        const { data: existingCompanyRequests } = await supabase
            .from('company_requests')
            .select('request_number')
            .order('created_at', { ascending: false })
            .limit(1);

        let nextNumber = 1;
        if (existingCompanyRequests && existingCompanyRequests.length > 0) {
            const lastRequestNumber = existingCompanyRequests[0].request_number;
            const match = lastRequestNumber.match(/COMP (\d+)/);
            if (match) {
                nextNumber = parseInt(match[1]) + 1;
            }
        }
        const requestNumber = `COMP ${nextNumber}`;

        // Create company request
        const newCompanyRequest = {
            request_number: requestNumber,
            full_name: originalRequest.full_name,
            phone: originalRequest.phone,
            laptop_brand: originalRequest.laptop_brand,
            laptop_model: originalRequest.laptop_model,
            serial_number: originalRequest.serial_number,
            received_date: originalRequest.received_date,
            problem_description: originalRequest.problem_description,
            priority: originalRequest.priority,
            status: originalRequest.status,
            admin_reply: originalRequest.admin_reply || null,
            technician: originalRequest.technician || null,
            technician_notes: originalRequest.technician_notes || null,
            cost: originalRequest.cost || 0,
            estimated_completion_date: originalRequest.estimated_completion_date || null,
            created_at: originalRequest.created_at,
            updated_at: new Date().toISOString()
        };

        const { data: companyRequest, error: companyError } = await supabase
            .from('company_requests')
            .insert([newCompanyRequest])
            .select();

        if (companyError) throw companyError;

        // Soft delete the original request
        await supabase
            .from('requests')
            .update({ deleted_at: new Date().toISOString() })
            .eq('id', req.params.id);

        res.status(201).json({
            companyRequest: companyRequest[0],
            message: 'Request converted to company request successfully'
        });
    } catch (error) {
        console.error('Error converting request to company request:', error);
        res.status(500).json({ error: error.message });
    }
});

module.exports = router;
